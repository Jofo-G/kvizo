-- Duel rules: the first duelist is the attacker, the second the defender.
--   1. The attacker stakes 1-3 points.
--   2. The defender picks question A, B or C; the host reads it out.
--      Until answers open, either duelist may play their Joker (once per session)
--      to swap it for a random question not used in this duel yet.
--   3. Both answer. When the host closes answers:
--        attacker correct (whatever the defender did)  attacker +stake, defender -stake
--        both wrong                                    attacker -stake, defender -stake
--        only the defender correct                     attacker -stake, defender  0
--
-- quiz_sessions.duel_state is now:
--   { question_id, duelist_ids: [attacker, defender], points: 1-3 | null,
--     variant: 1-3 | null (A-C), used_variants: [swapped away by Jokers],
--     started, spin }

-- ── The A / B / C questions of a duel ─────────────────────────
-- Members only: players must not see the questions or answers.
CREATE TABLE public.duel_questions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id      uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  position         integer NOT NULL CHECK (position BETWEEN 1 AND 3),
  text             text NOT NULL DEFAULT '',
  accepted_answers text[] NOT NULL DEFAULT '{}',
  UNIQUE (question_id, position)
);

ALTER TABLE public.duel_questions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "quiz members can manage duel_questions"
  ON public.duel_questions FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.questions q
      WHERE q.id = question_id
        AND public.is_quiz_member(q.quiz_id)
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.duel_questions TO authenticated;

-- Same rules as normalizeAnswer() in the app
CREATE OR REPLACE FUNCTION public.normalize_answer(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(
    regexp_replace(lower(trim(p_text)), '\s+', ' ', 'g'),
    '[.,!?;:''"]', '', 'g'
  );
$$;

-- ── Choices made on the duelists' phones ──────────────────────
-- The attacker's value is the stake, the defender's is the question (1-3 = A-C).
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

GRANT EXECUTE ON FUNCTION public.choose_in_duel(uuid, text, integer) TO anon, authenticated;

-- ── Joker ─────────────────────────────────────────────────────
ALTER TABLE public.session_players
  ADD COLUMN IF NOT EXISTS joker_used boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.use_joker(
  p_session_player_id uuid,
  p_player_token      text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_player  public.session_players;
  v_session public.quiz_sessions;
  v_duel    jsonb;
  v_used    jsonb;
  v_next    integer;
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
    OR NOT v_duel->'duelist_ids' ? p_session_player_id::text
    OR v_duel->>'variant' IS NULL
    OR coalesce((v_duel->>'started')::boolean, false)
  THEN
    RAISE EXCEPTION 'You cannot use a Joker right now';
  END IF;

  v_used := coalesce(v_duel->'used_variants', '[]'::jsonb) || jsonb_build_array(v_duel->'variant');

  SELECT n INTO v_next
  FROM generate_series(1, 3) AS n
  WHERE NOT v_used @> to_jsonb(n)
  ORDER BY random()
  LIMIT 1;

  IF v_next IS NULL THEN
    RAISE EXCEPTION 'There are no more questions in this duel';
  END IF;

  UPDATE public.session_players
  SET joker_used = true
  WHERE id = p_session_player_id AND NOT joker_used;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'You have already used your Joker';
  END IF;

  UPDATE public.quiz_sessions
  SET duel_state = v_duel || jsonb_build_object('variant', v_next, 'used_variants', v_used)
  WHERE id = v_session.id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.use_joker(uuid, text) TO anon, authenticated;

-- Host opens answers. Takes the question the host is looking at, so a Joker played
-- at the same moment is never overwritten or missed.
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

GRANT EXECUTE ON FUNCTION public.start_duel(uuid, integer) TO authenticated;

-- ── Scoring ───────────────────────────────────────────────────
-- Sets both duelists' points from the current is_correct flags. Safe to run
-- again after a change: scores move by the difference only.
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
        WHEN session_player_id = v_attacker AND v_attacker_correct THEN v_stake
        WHEN session_player_id = v_defender AND v_defender_correct AND NOT v_attacker_correct THEN 0
        ELSE -v_stake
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

-- Host closes the duel: stop answers, count a missing answer as wrong, award points.
CREATE OR REPLACE FUNCTION public.close_duel(p_session_id uuid)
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
    OR NOT coalesce((v_session.duel_state->>'started')::boolean, false)
  THEN
    RAISE EXCEPTION 'No duel is running';
  END IF;

  UPDATE public.quiz_sessions SET accepting_answers = false WHERE id = p_session_id;

  INSERT INTO public.answers (session_id, session_player_id, question_id, is_correct)
  SELECT p_session_id, duelist::uuid, v_session.current_question_id, false
  FROM jsonb_array_elements_text(v_session.duel_state->'duelist_ids') AS duelist
  ON CONFLICT (session_player_id, question_id) DO NOTHING;

  PERFORM public.settle_duel(p_session_id, v_session.current_question_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.close_duel(uuid) TO authenticated;

-- Re-create submit_answer (from 017): duels check the chosen question's answers
-- and leave the points to close_duel.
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
      WHERE dq.question_id = p_question_id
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

-- Re-create override_answer (from 017): re-settle the whole duel.
CREATE OR REPLACE FUNCTION public.override_answer(
  p_answer_id  uuid,
  p_is_correct boolean
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_answer   public.answers;
  v_question public.questions;
  v_points   integer := 0;
BEGIN
  SELECT * INTO v_answer FROM public.answers WHERE id = p_answer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Answer not found'; END IF;

  -- Verify caller is a quiz member
  IF NOT public.is_quiz_member(
    (SELECT quiz_id FROM public.quiz_sessions WHERE id = v_answer.session_id)
  ) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT * INTO v_question FROM public.questions WHERE id = v_answer.question_id;

  -- One duelist's result changes the other's points too
  IF v_question.type = 'DUEL' THEN
    UPDATE public.answers
    SET is_correct = p_is_correct, updated_at = now()
    WHERE id = p_answer_id;
    PERFORM public.settle_duel(v_answer.session_id, v_answer.question_id);
    RETURN;
  END IF;

  IF p_is_correct THEN
    IF v_question.type = 'PROGRESSIVE_HINTS' AND v_answer.hint_index_at_submission IS NOT NULL THEN
      SELECT points INTO v_points
      FROM public.question_hints
      WHERE question_id = v_question.id
        AND position = v_answer.hint_index_at_submission;
      v_points := coalesce(v_points, 0);
    ELSE
      v_points := coalesce(v_question.default_points, 1);
    END IF;
  ELSIF v_question.type IN ('MULTIPLE_CHOICE', 'OPEN') THEN
    v_points := -coalesce(v_question.negative_points, 0);
  END IF;

  -- Adjust score
  UPDATE public.session_players
  SET score = score - v_answer.points_awarded + v_points
  WHERE id = v_answer.session_player_id;

  UPDATE public.answers
  SET is_correct = p_is_correct,
      points_awarded = v_points,
      updated_at = now()
  WHERE id = p_answer_id;
END;
$$;

-- Re-create replace_quiz_from_export (from 013): carry the duel questions.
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

    INSERT INTO public.duel_questions (question_id, position, text, accepted_answers)
    SELECT question_id, duel_data.position, duel_data.text, duel_data.accepted_answers
    FROM jsonb_to_recordset(coalesce(question_data->'duel_questions', '[]'::jsonb))
      AS duel_data(position integer, text text, accepted_answers text[]);
  END LOOP;
END;
$$;

GRANT EXECUTE ON FUNCTION public.replace_quiz_from_export(uuid, jsonb) TO authenticated;
