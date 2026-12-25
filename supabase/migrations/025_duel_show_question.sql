-- Everyone sees the duel question on their phone once the host opens answers.
--
-- Players cannot read duel_questions, so start_duel copies the text (never the
-- answers) to duel_state.question_text. Not earlier: the attacker may still switch to
-- High-stakes until then, and must not know the question when deciding.

-- Re-create start_duel (from 023).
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
