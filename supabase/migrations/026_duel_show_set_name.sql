-- Players see the name of the set above the duel question, so start_duel copies it to
-- duel_state.set_name together with the question. Null when the set has no name.

-- Re-create start_duel (from 025).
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
  SET duel_state = duel_state || jsonb_build_object(
        'started', true,
        'set_name', (
          SELECT nullif(trim(s.name), '')
          FROM public.duel_sets s
          WHERE s.id = (duel_state->>'set_id')::uuid
        ),
        'question_text', (
          SELECT nullif(trim(dq.text), '')
          FROM public.duel_questions dq
          WHERE dq.set_id = (duel_state->>'set_id')::uuid AND dq.position = p_variant
        )
      ),
      duel_used = CASE
        WHEN duel_state->>'set_id' IS NULL THEN duel_used
        ELSE duel_used || to_jsonb((duel_state->>'set_id') || ':' || p_variant)
      END,
      current_question_started_at = now(),
      accepting_answers = true
  WHERE id = p_session_id;
END;
$$;
