-- The attacker's stake is now the only choice in a duel. As soon as it is made, the
-- database draws the question at random: first one of the defender's sets, then a
-- question of that set that has not been played in this session yet.
--
-- duel_state loses needs_set; set_id and variant are filled in by the draw.

-- ── A player can have several sets ────────────────────────────
-- Empty means any set of the quiz. IDs of deleted sets are ignored.
ALTER TABLE public.session_players
  ADD COLUMN duel_set_ids uuid[] NOT NULL DEFAULT '{}';

UPDATE public.session_players SET duel_set_ids = ARRAY[duel_set_id] WHERE duel_set_id IS NOT NULL;

ALTER TABLE public.session_players DROP COLUMN duel_set_id;

DROP FUNCTION public.choose_duel_set(uuid, uuid);

-- ── Stake and draw ────────────────────────────────────────────
-- Internal: callers check who is asking.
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

  -- A repeated question is the last resort: when all of the defender's questions
  -- were played, one from another set comes first.
  WITH candidates AS (
    SELECT
      dq.set_id, dq.position,
      CASE
        WHEN v_session.duel_used ? (dq.set_id || ':' || dq.position) THEN 2
        ELSE 0
      END + CASE WHEN v_own IS NULL OR dq.set_id = ANY (v_own) THEN 0 ELSE 1 END AS rank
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

REVOKE EXECUTE ON FUNCTION public.set_duel_stake(uuid, integer) FROM PUBLIC, anon, authenticated;

-- Re-create choose_in_duel (from 023): only the attacker has something to choose.
CREATE OR REPLACE FUNCTION public.choose_in_duel(
  p_session_player_id uuid,
  p_player_token      text,
  p_value             integer
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_session_id uuid;
BEGIN
  SELECT session_id INTO v_session_id
  FROM public.session_players
  WHERE id = p_session_player_id
    AND player_token_hash = encode(digest(p_player_token, 'sha256'), 'hex');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid player token';
  END IF;

  -- Locked, so that the attacker cannot be re-rolled between this check and the stake
  PERFORM 1 FROM public.quiz_sessions
  WHERE id = v_session_id
    AND duel_state->'duelist_ids'->>0 = p_session_player_id::text
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'It is not your turn to choose';
  END IF;

  PERFORM public.set_duel_stake(v_session_id, p_value);
END;
$$;

-- The host can choose the stake on behalf of the attacker
CREATE OR REPLACE FUNCTION public.stake_duel(p_session_id uuid, p_points integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NOT coalesce(public.is_quiz_member(
    (SELECT quiz_id FROM public.quiz_sessions WHERE id = p_session_id)
  ), false) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  PERFORM public.set_duel_stake(p_session_id, p_points);
END;
$$;

GRANT EXECUTE ON FUNCTION public.stake_duel(uuid, integer) TO authenticated;
