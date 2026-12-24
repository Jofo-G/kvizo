-- New duel scoring for the defender. The attacker still wins or loses the stake.
--
--   attacker | defender | attacker gets | defender gets
--   correct  | correct  | +stake        | -stake
--   correct  | wrong    | +stake        | -(1 + stake)
--   wrong    | correct  | -stake        | +1
--   wrong    | wrong    | -stake        | -1
--
-- Duels that are already closed keep their points, unless the host changes a
-- result in one, which settles that duel again by these rules.
CREATE OR REPLACE FUNCTION public.settle_duel(p_session_id uuid, p_question_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_duel     jsonb;
  v_stake    integer;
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

  v_stake    := (v_duel->>'points')::integer;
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

-- Internal: only reachable through close_duel and override_answer
REVOKE EXECUTE ON FUNCTION public.settle_duel(uuid, uuid) FROM PUBLIC, anon, authenticated;
