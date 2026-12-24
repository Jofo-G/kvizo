-- High-stakes can be used in every duel; it was limited to once per session.

-- Re-create use_high_stakes (from 020) without the limit.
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

-- Re-create close_high_stakes (from 020) without marking it as used.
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

  UPDATE public.quiz_sessions
  SET duel_state = duel_state || '{"started": true}'::jsonb,
      accepting_answers = false
  WHERE id = p_session_id;

  PERFORM public.settle_duel(p_session_id, v_session.current_question_id);
END;
$$;

ALTER TABLE public.session_players DROP COLUMN IF EXISTS high_stakes_used;
