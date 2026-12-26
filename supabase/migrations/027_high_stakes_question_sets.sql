-- The host can choose which question sets High-stakes draws from. When the attacker
-- goes High-stakes, the database replaces the drawn duel question with a random one
-- from those sets. Without any (or once all of them were played) set_id and variant are
-- null and the host asks a question of their own, as before.

-- Empty means the host asks their own questions. IDs of deleted sets are ignored.
ALTER TABLE public.quiz_sessions
  ADD COLUMN high_stakes_set_ids uuid[] NOT NULL DEFAULT '{}';

-- Re-create use_high_stakes (from 021): draw the question.
CREATE OR REPLACE FUNCTION public.use_high_stakes(
  p_session_player_id uuid,
  p_player_token      text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_player  public.session_players;
  v_session public.quiz_sessions;
  v_duel    jsonb;
  v_set_id  uuid;
  v_variant integer;
BEGIN
  SELECT * INTO v_player
  FROM public.session_players
  WHERE id = p_session_player_id
    AND player_token_hash = encode(digest(p_player_token, 'sha256'), 'hex');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid player token';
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

  -- A second call must not draw another question
  IF coalesce((v_duel->>'high_stakes')::boolean, false) THEN
    RETURN;
  END IF;

  -- A random set first, then a random question of it. Never a repeated one: with
  -- triple points at stake, the host's own question is the better last resort.
  WITH candidates AS (
    SELECT dq.set_id, dq.position
    FROM public.duel_questions dq
    JOIN public.duel_sets s ON s.id = dq.set_id
    WHERE s.quiz_id = v_session.quiz_id
      AND s.id = ANY (v_session.high_stakes_set_ids)
      AND NOT v_session.duel_used ? (dq.set_id || ':' || dq.position)
      -- The host reads it out loud, so it needs a text
      AND trim(dq.text) <> ''
  ), drawn_set AS (
    SELECT set_id FROM (SELECT DISTINCT set_id FROM candidates) AS sets
    ORDER BY random() LIMIT 1
  )
  SELECT candidates.set_id, candidates.position INTO v_set_id, v_variant
  FROM candidates JOIN drawn_set USING (set_id)
  ORDER BY random() LIMIT 1;

  -- Used from the draw on, because the host may read it out right away
  UPDATE public.quiz_sessions
  SET duel_state = v_duel || jsonb_build_object(
        'high_stakes', true, 'set_id', v_set_id, 'variant', v_variant
      ),
      duel_used = CASE
        WHEN v_set_id IS NULL THEN duel_used
        ELSE duel_used || to_jsonb(v_set_id || ':' || v_variant)
      END
  WHERE id = v_session.id;
END;
$$;

-- Re-create set_duel_stake (from 024): keep the High-stakes sets for High-stakes, unless
-- the defender was given one or no other question is left.
CREATE OR REPLACE FUNCTION public.set_duel_stake(p_session_id uuid, p_points integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_session public.quiz_sessions;
  v_duel    jsonb;
  v_own     uuid[];
  v_set_id  uuid;
  v_variant integer;
BEGIN
  IF p_points IS NULL OR p_points NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'Choose a value from 1 to 3';
  END IF;

  SELECT * INTO v_session
  FROM public.quiz_sessions
  WHERE id = p_session_id AND status = 'RUNNING'
  FOR UPDATE;

  v_duel := v_session.duel_state;

  IF v_duel IS NULL
    OR v_duel->>'question_id' IS DISTINCT FROM v_session.current_question_id::text
    OR jsonb_array_length(v_duel->'duelist_ids') <> 2
    OR v_duel->>'points' IS NOT NULL
    OR coalesce((v_duel->>'started')::boolean, false)
  THEN
    RAISE EXCEPTION 'There is nothing to choose right now';
  END IF;

  -- The defender's sets, or every set when they have none
  SELECT array_agg(s.id) INTO v_own
  FROM public.duel_sets s
  JOIN public.session_players p ON s.id = ANY (p.duel_set_ids)
  WHERE p.id = (v_duel->'duelist_ids'->>1)::uuid
    AND s.quiz_id = v_session.quiz_id;

  -- Lowest rank wins: the defender's sets, then other sets, then High-stakes sets.
  -- A repeated question is the last resort, in the same order.
  WITH candidates AS (
    SELECT
      dq.set_id, dq.position,
      CASE
        WHEN v_session.duel_used ? (dq.set_id || ':' || dq.position) THEN 3
        ELSE 0
      END + CASE
        WHEN dq.set_id = ANY (v_own) THEN 0
        WHEN dq.set_id = ANY (v_session.high_stakes_set_ids) THEN 2
        WHEN v_own IS NULL THEN 0
        ELSE 1
      END AS rank
    FROM public.duel_questions dq
    JOIN public.duel_sets s ON s.id = dq.set_id
    WHERE s.quiz_id = v_session.quiz_id
      -- Skip questions that were never filled in
      AND (trim(dq.text) <> '' OR dq.accepted_answers <> '{}')
  ), best AS (
    SELECT set_id, position FROM candidates
    WHERE rank = (SELECT min(rank) FROM candidates)
  ), drawn_set AS (
    SELECT set_id FROM (SELECT DISTINCT set_id FROM best) AS sets
    ORDER BY random() LIMIT 1
  )
  SELECT best.set_id, best.position INTO v_set_id, v_variant
  FROM best JOIN drawn_set USING (set_id)
  ORDER BY random() LIMIT 1;

  -- A quiz without questions still works: the host asks one of their own
  UPDATE public.quiz_sessions
  SET duel_state = (v_duel - 'needs_set') || jsonb_build_object(
    'points', p_points, 'set_id', v_set_id, 'variant', coalesce(v_variant, 1)
  )
  WHERE id = p_session_id;
END;
$$;
