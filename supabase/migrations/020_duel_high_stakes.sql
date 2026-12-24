-- High-stakes replaces the Joker.
--
-- Once per session, an attacker who has chosen their stake may face the quiz
-- master instead of the defender. The host asks a question out loud and marks
-- the answer right or wrong: the attacker wins or loses three times the stake
-- (3, 6 or 9) and the defender is out of the duel, with no points either way.

DROP FUNCTION IF EXISTS public.use_joker(uuid, text);
ALTER TABLE public.session_players DROP COLUMN IF EXISTS joker_used;

ALTER TABLE public.session_players
  ADD COLUMN IF NOT EXISTS high_stakes_used boolean NOT NULL DEFAULT false;

-- The attacker switches to high-stakes; possible until answers open.
-- It only counts as used once the host has settled it, so a re-roll gives it back.
CREATE OR REPLACE FUNCTION public.use_high_stakes(
  p_session_player_id uuid,
  p_player_token      text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_player  public.session_players;
  v_session public.quiz_sessions;
  v_duel    jsonb;
BEGIN
  SELECT * INTO v_player
  FROM public.session_players
  WHERE id = p_session_player_id
    AND player_token_hash = encode(digest(p_player_token, 'sha256'), 'hex');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid player token';
  END IF;

  IF v_player.high_stakes_used THEN
    RAISE EXCEPTION 'You have already used High-stakes';
  END IF;

  SELECT * INTO v_session
  FROM public.quiz_sessions
  WHERE id = v_player.session_id AND status = 'RUNNING'
  FOR UPDATE;

  v_duel := v_session.duel_state;

  IF v_duel IS NULL
    OR v_duel->>'question_id' IS DISTINCT FROM v_session.current_question_id::text
    OR v_duel->'duelist_ids'->>0 IS DISTINCT FROM p_session_player_id::text
    OR v_duel->>'points' IS NULL
    OR coalesce((v_duel->>'started')::boolean, false)
  THEN
    RAISE EXCEPTION 'You cannot use High-stakes right now';
  END IF;

  UPDATE public.quiz_sessions
  SET duel_state = v_duel || '{"high_stakes": true, "variant": null}'::jsonb
  WHERE id = v_session.id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.use_high_stakes(uuid, text) TO anon, authenticated;

-- Re-create choose_in_duel (from 018): the defender has nothing to pick in high-stakes.
CREATE OR REPLACE FUNCTION public.choose_in_duel(
  p_session_player_id uuid,
  p_player_token      text,
  p_value             integer
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_session_id uuid;
  v_question_id uuid;
  v_duel       jsonb;
  v_key        text;
BEGIN
  SELECT session_id INTO v_session_id
  FROM public.session_players
  WHERE id = p_session_player_id
    AND player_token_hash = encode(digest(p_player_token, 'sha256'), 'hex');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid player token';
  END IF;

  IF p_value IS NULL OR p_value NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'Choose a value from 1 to 3';
  END IF;

  SELECT duel_state, current_question_id INTO v_duel, v_question_id
  FROM public.quiz_sessions
  WHERE id = v_session_id AND status = 'RUNNING'
  FOR UPDATE;

  IF v_duel IS NULL
    OR v_duel->>'question_id' IS DISTINCT FROM v_question_id::text
    OR jsonb_array_length(v_duel->'duelist_ids') <> 2
    OR coalesce((v_duel->>'started')::boolean, false)
  THEN
    RAISE EXCEPTION 'There is nothing to choose right now';
  END IF;

  IF v_duel->'duelist_ids'->>0 = p_session_player_id::text AND v_duel->>'points' IS NULL THEN
    v_key := 'points';
  ELSIF v_duel->'duelist_ids'->>1 = p_session_player_id::text
    AND v_duel->>'points' IS NOT NULL AND v_duel->>'variant' IS NULL
    AND NOT coalesce((v_duel->>'high_stakes')::boolean, false)
  THEN
    v_key := 'variant';
  ELSE
    RAISE EXCEPTION 'It is not your turn to choose';
  END IF;

  UPDATE public.quiz_sessions
  SET duel_state = v_duel || jsonb_build_object(v_key, p_value)
  WHERE id = v_session_id;
END;
$$;

-- Re-create start_duel (from 018): high-stakes never opens answers on the phones.
CREATE OR REPLACE FUNCTION public.start_duel(p_session_id uuid, p_variant integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_session public.quiz_sessions;
BEGIN
  SELECT * INTO v_session FROM public.quiz_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  IF NOT public.is_quiz_member(v_session.quiz_id) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF v_session.duel_state->>'question_id' IS DISTINCT FROM v_session.current_question_id::text
    OR v_session.duel_state->>'points' IS NULL
    OR v_session.duel_state->>'variant' IS NULL
    OR coalesce((v_session.duel_state->>'high_stakes')::boolean, false)
  THEN
    RAISE EXCEPTION 'The duel is not ready yet';
  END IF;
  IF (v_session.duel_state->>'variant')::integer IS DISTINCT FROM p_variant THEN
    RAISE EXCEPTION 'The question has just changed';
  END IF;

  UPDATE public.quiz_sessions
  SET duel_state = duel_state || '{"started": true}'::jsonb,
      current_question_started_at = now(),
      accepting_answers = true
  WHERE id = p_session_id;
END;
$$;

-- Re-create settle_duel (from 019): high-stakes triples the stake and leaves the
-- defender at 0.
CREATE OR REPLACE FUNCTION public.settle_duel(p_session_id uuid, p_question_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_duel     jsonb;
  v_stake    integer;
  v_high_stakes boolean;
  v_attacker uuid;
  v_defender uuid;
  v_attacker_correct boolean;
  v_defender_correct boolean;
  v_row      record;
BEGIN
  SELECT duel_state INTO v_duel
  FROM public.quiz_sessions
  WHERE id = p_session_id
    AND duel_state->>'question_id' = p_question_id::text
  FOR UPDATE;

  IF v_duel IS NULL OR v_duel->>'points' IS NULL THEN
    RAISE EXCEPTION 'This duel is no longer active';
  END IF;

  v_high_stakes := coalesce((v_duel->>'high_stakes')::boolean, false);
  v_stake    := (v_duel->>'points')::integer * CASE WHEN v_high_stakes THEN 3 ELSE 1 END;
  v_attacker := (v_duel->'duelist_ids'->>0)::uuid;
  v_defender := (v_duel->'duelist_ids'->>1)::uuid;

  SELECT
    coalesce(bool_or(is_correct) FILTER (WHERE session_player_id = v_attacker), false),
    coalesce(bool_or(is_correct) FILTER (WHERE session_player_id = v_defender), false)
  INTO v_attacker_correct, v_defender_correct
  FROM public.answers
  WHERE session_id = p_session_id AND question_id = p_question_id;

  FOR v_row IN
    SELECT
      id, session_player_id, points_awarded AS old_points,
      CASE
        WHEN session_player_id = v_attacker THEN
          CASE WHEN v_attacker_correct THEN v_stake ELSE -v_stake END
        WHEN v_high_stakes THEN 0
        ELSE
          -- Defender: loses the stake whenever the attacker was right, plus 1 more if wrong
          CASE
            WHEN v_defender_correct AND v_attacker_correct THEN -v_stake
            WHEN v_defender_correct THEN 1
            WHEN v_attacker_correct THEN -1 - v_stake
            ELSE -1
          END
      END AS new_points
    FROM public.answers
    WHERE session_id = p_session_id AND question_id = p_question_id
      AND session_player_id IN (v_attacker, v_defender)
  LOOP
    UPDATE public.answers SET points_awarded = v_row.new_points WHERE id = v_row.id;
    UPDATE public.session_players
    SET score = score + v_row.new_points - v_row.old_points
    WHERE id = v_row.session_player_id;
  END LOOP;
END;
$$;

-- Host marks the attacker's spoken answer right or wrong. Can be corrected
-- later like any other answer, through override_answer.
CREATE OR REPLACE FUNCTION public.close_high_stakes(p_session_id uuid, p_is_correct boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_session  public.quiz_sessions;
  v_attacker uuid;
BEGIN
  SELECT * INTO v_session FROM public.quiz_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  IF NOT public.is_quiz_member(v_session.quiz_id) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF v_session.duel_state->>'question_id' IS DISTINCT FROM v_session.current_question_id::text
    OR NOT coalesce((v_session.duel_state->>'high_stakes')::boolean, false)
    OR coalesce((v_session.duel_state->>'started')::boolean, false)
  THEN
    RAISE EXCEPTION 'No high-stakes duel is waiting for a result';
  END IF;

  v_attacker := (v_session.duel_state->'duelist_ids'->>0)::uuid;

  INSERT INTO public.answers (session_id, session_player_id, question_id, is_correct)
  VALUES (p_session_id, v_attacker, v_session.current_question_id, coalesce(p_is_correct, false))
  ON CONFLICT (session_player_id, question_id)
    DO UPDATE SET is_correct = excluded.is_correct, updated_at = now();

  UPDATE public.session_players SET high_stakes_used = true WHERE id = v_attacker;

  UPDATE public.quiz_sessions
  SET duel_state = duel_state || '{"started": true}'::jsonb,
      accepting_answers = false
  WHERE id = p_session_id;

  PERFORM public.settle_duel(p_session_id, v_session.current_question_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.close_high_stakes(uuid, boolean) TO authenticated;
