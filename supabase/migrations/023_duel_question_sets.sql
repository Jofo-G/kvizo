-- Duel questions now belong to the quiz instead of to one DUEL question. A quiz has
-- any number of sets, each with questions A / B / C, and a DUEL question is only a
-- placeholder. Which set is played depends on the defender: the one the host has
-- assigned to them for this session, or else the one the host picks during the duel.
--
-- duel_state gains
--   set_id:    the set being played, null when none is chosen or the quiz has none
--   needs_set: true while the defender has to wait for the host to pick a set

-- ── Sets ──────────────────────────────────────────────────────
-- Members only, like the questions: a name may give a topic away.
CREATE TABLE public.duel_sets (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id  uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  position integer NOT NULL,
  name     text NOT NULL DEFAULT ''
);

CREATE INDEX duel_sets_quiz_id_idx ON public.duel_sets (quiz_id);

ALTER TABLE public.duel_sets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "quiz members can manage duel_sets"
  ON public.duel_sets FOR ALL
  USING (public.is_quiz_member(quiz_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.duel_sets TO authenticated;

-- Every existing duel with something filled in becomes a set of its quiz,
-- reusing the ID of its question.
INSERT INTO public.duel_sets (id, quiz_id, position, name)
SELECT
  q.id, q.quiz_id,
  row_number() OVER (PARTITION BY q.quiz_id ORDER BY q.position),
  coalesce(nullif(trim(q.text), ''), 'Duel Q' || q.position)
FROM public.questions q
WHERE EXISTS (
  SELECT 1 FROM public.duel_questions dq
  WHERE dq.question_id = q.id AND (trim(dq.text) <> '' OR dq.accepted_answers <> '{}')
);

DROP POLICY "quiz members can manage duel_questions" ON public.duel_questions;

ALTER TABLE public.duel_questions
  ADD COLUMN set_id uuid REFERENCES public.duel_sets(id) ON DELETE CASCADE;

UPDATE public.duel_questions dq SET set_id = dq.question_id
WHERE EXISTS (SELECT 1 FROM public.duel_sets s WHERE s.id = dq.question_id);

-- What is left belongs to duels that were never filled in
DELETE FROM public.duel_questions WHERE set_id IS NULL;

ALTER TABLE public.duel_questions
  ALTER COLUMN set_id SET NOT NULL,
  DROP COLUMN question_id,
  ADD CONSTRAINT duel_questions_set_id_position_key UNIQUE (set_id, position);

CREATE POLICY "quiz members can manage duel_questions"
  ON public.duel_questions FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.duel_sets s
      WHERE s.id = set_id
        AND public.is_quiz_member(s.quiz_id)
    )
  );

-- ── Per session ───────────────────────────────────────────────
-- The set a player gets whenever they are the defender
ALTER TABLE public.session_players
  ADD COLUMN duel_set_id uuid REFERENCES public.duel_sets(id) ON DELETE SET NULL;

-- Questions already played, as "set_id:variant", so that they are not picked again
ALTER TABLE public.quiz_sessions
  ADD COLUMN duel_used jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Host picks the set during a duel. A function rather than a plain update of
-- duel_state, because the attacker may be choosing the stake at the same moment and
-- neither choice may overwrite the other.
CREATE OR REPLACE FUNCTION public.choose_duel_set(p_session_id uuid, p_set_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_session public.quiz_sessions;
BEGIN
  SELECT * INTO v_session FROM public.quiz_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  IF NOT public.is_quiz_member(v_session.quiz_id) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF v_session.duel_state IS NULL
    OR v_session.duel_state->>'question_id' IS DISTINCT FROM v_session.current_question_id::text
    OR jsonb_array_length(v_session.duel_state->'duelist_ids') <> 2
    OR v_session.duel_state->>'variant' IS NOT NULL
    OR coalesce((v_session.duel_state->>'high_stakes')::boolean, false)
    OR coalesce((v_session.duel_state->>'started')::boolean, false)
  THEN
    RAISE EXCEPTION 'The question set cannot be changed right now';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.duel_sets WHERE id = p_set_id AND quiz_id = v_session.quiz_id
  ) THEN
    RAISE EXCEPTION 'This question set does not exist';
  END IF;

  UPDATE public.quiz_sessions
  SET duel_state = duel_state || jsonb_build_object('set_id', p_set_id, 'needs_set', false)
  WHERE id = p_session_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.choose_duel_set(uuid, uuid) TO authenticated;

-- Re-create choose_in_duel (from 020): the defender waits for the host's set.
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
    IF coalesce((v_duel->>'needs_set')::boolean, false) THEN
      RAISE EXCEPTION 'The host is still choosing the questions';
    END IF;
    v_key := 'variant';
  ELSE
    RAISE EXCEPTION 'It is not your turn to choose';
  END IF;

  UPDATE public.quiz_sessions
  SET duel_state = v_duel || jsonb_build_object(v_key, p_value)
  WHERE id = v_session_id;
END;
$$;

-- Re-create start_duel (from 020): remember the question as used.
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
      duel_used = CASE
        WHEN duel_state->>'set_id' IS NULL THEN duel_used
        ELSE duel_used || to_jsonb((duel_state->>'set_id') || ':' || p_variant)
      END,
      current_question_started_at = now(),
      accepting_answers = true
  WHERE id = p_session_id;
END;
$$;

-- Re-create submit_answer (from 018): check against the set being played.
CREATE OR REPLACE FUNCTION public.submit_answer(
  p_session_player_id uuid,
  p_player_token      text,
  p_question_id       uuid,
  p_answer_text       text DEFAULT NULL,
  p_selected_option_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_player      public.session_players;
  v_session     public.quiz_sessions;
  v_question    public.questions;
  v_is_correct  boolean := false;
  v_points      integer := 0;
  v_hint_index  integer;
  v_token_hash  text;
  v_answer_id   uuid;
  v_existing    public.answers;
BEGIN
  v_token_hash := encode(digest(p_player_token, 'sha256'), 'hex');

  -- Authenticate player
  SELECT * INTO v_player
  FROM public.session_players
  WHERE id = p_session_player_id
    AND player_token_hash = v_token_hash;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid player token';
  END IF;

  -- Get session
  SELECT * INTO v_session
  FROM public.quiz_sessions
  WHERE id = v_player.session_id
    AND accepting_answers = true
    AND current_question_id = p_question_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Answers not currently accepted for this question';
  END IF;

  v_hint_index := v_session.current_hint_index;

  -- Get question
  SELECT * INTO v_question
  FROM public.questions WHERE id = p_question_id;

  -- Only the two chosen duelists may answer a duel
  IF v_question.type = 'DUEL' AND NOT coalesce(
    v_session.duel_state->>'question_id' = p_question_id::text
    AND v_session.duel_state->'duelist_ids' ? p_session_player_id::text,
    false
  ) THEN
    RAISE EXCEPTION 'Only the duelists can answer this question';
  END IF;

  -- Determine correctness & points
  IF v_question.type = 'DUEL' THEN
    -- Points depend on both answers, so they are awarded by close_duel
    v_is_correct := EXISTS (
      SELECT 1
      FROM public.duel_questions dq, unnest(dq.accepted_answers) AS accepted
      WHERE dq.set_id = (v_session.duel_state->>'set_id')::uuid
        AND dq.position = (v_session.duel_state->>'variant')::integer
        AND public.normalize_answer(accepted) <> ''
        AND public.normalize_answer(accepted) = public.normalize_answer(p_answer_text)
    );

  ELSIF v_question.type = 'MULTIPLE_CHOICE' THEN
    SELECT is_correct INTO v_is_correct
    FROM public.question_options
    WHERE id = p_selected_option_id;
    v_is_correct := coalesce(v_is_correct, false);

    IF v_is_correct THEN
      v_points := coalesce(v_question.default_points, 1);
    ELSE
      v_points := -coalesce(v_question.negative_points, 0);
    END IF;

  ELSIF v_question.type IN ('OPEN', 'PROGRESSIVE_HINTS') THEN
    -- Normalize and compare
    DECLARE
      v_normalized text;
    BEGIN
      v_normalized := lower(trim(regexp_replace(p_answer_text, '\s+', ' ', 'g')));
      SELECT true INTO v_is_correct
      FROM public.accepted_answers
      WHERE question_id = p_question_id
        AND normalized_answer = v_normalized
      LIMIT 1;
      v_is_correct := coalesce(v_is_correct, false);
    END;

    IF v_is_correct THEN
      IF v_question.type = 'PROGRESSIVE_HINTS' AND v_hint_index IS NOT NULL THEN
        SELECT points INTO v_points
        FROM public.question_hints
        WHERE question_id = p_question_id
          AND position = v_hint_index;
        v_points := coalesce(v_points, 0);
      ELSE
        v_points := coalesce(v_question.default_points, 1);
      END IF;
    ELSIF v_question.type = 'OPEN' THEN
      v_points := -coalesce(v_question.negative_points, 0);
    END IF;
  END IF;

  -- Upsert answer (one per player/question)
  SELECT * INTO v_existing
  FROM public.answers
  WHERE session_player_id = p_session_player_id
    AND question_id = p_question_id;

  IF FOUND THEN
    -- Only allow update for non-progressive types in MVP
    IF v_question.type = 'PROGRESSIVE_HINTS' THEN
      RAISE EXCEPTION 'Answer already submitted for this question';
    END IF;

    -- Undo previous points
    UPDATE public.session_players
    SET score = score - v_existing.points_awarded
    WHERE id = p_session_player_id;

    UPDATE public.answers
    SET answer_text = p_answer_text,
        selected_option_id = p_selected_option_id,
        hint_index_at_submission = v_hint_index,
        is_correct = v_is_correct,
        points_awarded = v_points,
        updated_at = now()
    WHERE id = v_existing.id
    RETURNING id INTO v_answer_id;
  ELSE
    INSERT INTO public.answers
      (session_id, session_player_id, question_id, answer_text,
       selected_option_id, hint_index_at_submission, is_correct, points_awarded,
       question_started_at)
    VALUES
      (v_player.session_id, p_session_player_id, p_question_id, p_answer_text,
       p_selected_option_id, v_hint_index, v_is_correct, v_points,
       v_session.current_question_started_at)
    RETURNING id INTO v_answer_id;
  END IF;

  -- Update player score
  UPDATE public.session_players
  SET score = score + v_points
  WHERE id = p_session_player_id;

  RETURN jsonb_build_object(
    'answer_id', v_answer_id,
    'is_correct', v_is_correct,
    'points_awarded', v_points
  );
END;
$$;

-- Re-create replace_quiz_from_export (from 018): sets belong to the quiz.
CREATE OR REPLACE FUNCTION public.replace_quiz_from_export(
  p_quiz_id uuid,
  p_quiz jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  question_data jsonb;
  question_id uuid;
  question_position integer := 0;
  set_data jsonb;
  new_set_id uuid;
  set_position integer := 0;
BEGIN
  IF NOT public.is_quiz_member(p_quiz_id) THEN
    RAISE EXCEPTION 'You do not have access to this quiz';
  END IF;

  UPDATE public.quizzes
  SET
    name = p_quiz->'quiz'->>'name',
    description = p_quiz->'quiz'->>'description',
    updated_at = now()
  WHERE id = p_quiz_id;

  DELETE FROM public.questions WHERE quiz_id = p_quiz_id;
  DELETE FROM public.duel_sets WHERE quiz_id = p_quiz_id;

  FOR set_data IN
    SELECT value
    FROM jsonb_array_elements(coalesce(p_quiz->'duel_sets', '[]'::jsonb))
  LOOP
    set_position := set_position + 1;
    INSERT INTO public.duel_sets (quiz_id, position, name)
    VALUES (p_quiz_id, set_position, coalesce(set_data->>'name', ''))
    RETURNING id INTO new_set_id;

    INSERT INTO public.duel_questions (set_id, position, text, accepted_answers)
    SELECT new_set_id, duel_data.position, duel_data.text, duel_data.accepted_answers
    FROM jsonb_to_recordset(coalesce(set_data->'questions', '[]'::jsonb))
      AS duel_data(position integer, text text, accepted_answers text[]);
  END LOOP;

  FOR question_data IN
    SELECT value
    FROM jsonb_array_elements(p_quiz->'questions')
  LOOP
    question_position := question_position + 1;
    INSERT INTO public.questions (quiz_id, position, type, text, default_points, negative_points)
    VALUES (
      p_quiz_id,
      question_position,
      question_data->>'type',
      question_data->>'text',
      (question_data->>'default_points')::integer,
      coalesce((question_data->>'negative_points')::integer, 0)
    )
    RETURNING id INTO question_id;

    INSERT INTO public.question_options (question_id, position, text, is_correct)
    SELECT question_id, option_data.position, option_data.text, option_data.is_correct
    FROM jsonb_to_recordset(coalesce(question_data->'options', '[]'::jsonb))
      AS option_data(position integer, text text, is_correct boolean);

    INSERT INTO public.accepted_answers (question_id, answer, normalized_answer)
    SELECT
      question_id,
      answer_data.answer,
      regexp_replace(
        regexp_replace(lower(trim(answer_data.answer)), '\s+', ' ', 'g'),
        '[.,!?;:''"]',
        '',
        'g'
      )
    FROM jsonb_array_elements_text(coalesce(question_data->'accepted_answers', '[]'::jsonb))
      AS answer_data(answer);

    INSERT INTO public.question_hints (question_id, position, text, points)
    SELECT question_id, hint_data.position, hint_data.text, hint_data.points
    FROM jsonb_to_recordset(coalesce(question_data->'hints', '[]'::jsonb))
      AS hint_data(position integer, text text, points integer);
  END LOOP;
END;
$$;
