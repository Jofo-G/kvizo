-- Quiz members can delete sessions. Players and answers go with them (cascade).
DROP POLICY IF EXISTS "quiz members can delete sessions" ON public.quiz_sessions;
CREATE POLICY "quiz members can delete sessions"
  ON public.quiz_sessions FOR DELETE
  USING (public.is_quiz_member(quiz_id));
