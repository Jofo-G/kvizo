import { supabase } from '@/supabase/client'
import type { AcceptedAnswer, Answer, DuelSet, FeaturedSession, Question, QuestionHint, QuestionOption, Quiz, QuizExport, QuizExportQuestion, QuizOwnerCandidate, QuizSession, SessionPlayer } from '@/shared/types'

// ── Quizzes ────────────────────────────────────────────────

export async function fetchMyQuizzes(): Promise<Quiz[]> {
  const { data, error } = await supabase
    .from('quizzes')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return data as Quiz[]
}

export async function fetchQuiz(quizId: string): Promise<Quiz> {
  const { data, error } = await supabase
    .from('quizzes')
    .select('*')
    .eq('id', quizId)
    .single()
  if (error) throw error
  return data as Quiz
}

export async function createQuiz(name: string, description?: string): Promise<Quiz> {
  const { data, error } = await supabase.rpc('create_quiz', {
    p_name: name,
    p_description: description ?? null,
  })
  if (error) throw error
  return data as Quiz
}

export async function updateQuiz(quizId: string, updates: Partial<Pick<Quiz, 'name' | 'description'>>): Promise<void> {
  const { error } = await supabase
    .from('quizzes')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', quizId)
  if (error) throw error
}

export async function deleteQuiz(quizId: string): Promise<void> {
  const { error } = await supabase.from('quizzes').delete().eq('id', quizId)
  if (error) throw error
}

export async function fetchQuizOwnerCandidates(quizId: string): Promise<QuizOwnerCandidate[]> {
  const { data, error } = await supabase.rpc('list_quiz_owner_candidates', { p_quiz_id: quizId })
  if (error) throw error
  return data as QuizOwnerCandidate[]
}

export async function setQuizOwner(quizId: string, userId: string, isOwner: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_quiz_owner', {
    p_quiz_id: quizId,
    p_user_id: userId,
    p_is_owner: isOwner,
  })
  if (error) throw error
}

// ── Questions ──────────────────────────────────────────────

export async function fetchQuestions(quizId: string): Promise<Question[]> {
  const { data, error } = await supabase
    .from('questions')
    .select('*')
    .eq('quiz_id', quizId)
    .order('position')
  if (error) throw error
  return data as Question[]
}

export async function createQuestion(
  quizId: string,
  position: number,
  type: Question['type'],
): Promise<Question> {
  const { data, error } = await supabase
    .from('questions')
    .insert({ quiz_id: quizId, position, type })
    .select()
    .single()
  if (error) throw error
  return data as Question
}

export async function updateQuestion(
  questionId: string,
  updates: Partial<Omit<Question, 'id' | 'quiz_id' | 'created_at' | 'updated_at'>>,
): Promise<void> {
  const { error } = await supabase
    .from('questions')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', questionId)
  if (error) throw error
}

export async function deleteQuestion(questionId: string): Promise<void> {
  const { error } = await supabase.from('questions').delete().eq('id', questionId)
  if (error) throw error
}

export async function exportQuiz(quiz: Quiz, questions: Question[]): Promise<QuizExport> {
  const duelSets = await fetchDuelSets(quiz.id)
  const exportedQuestions = await Promise.all(
    questions.map(async (question) => {
      const [options, acceptedAnswers, hints] = await Promise.all([
        question.type === 'MULTIPLE_CHOICE' ? fetchOptions(question.id) : Promise.resolve([]),
        question.type === 'OPEN' || question.type === 'PROGRESSIVE_HINTS'
          ? fetchAcceptedAnswers(question.id)
          : Promise.resolve([]),
        question.type === 'PROGRESSIVE_HINTS' ? fetchHints(question.id) : Promise.resolve([]),
      ])

      return {
        type: question.type,
        text: question.text,
        default_points: question.default_points,
        negative_points: question.negative_points,
        options: options.map(({ position, text, is_correct }) => ({ position, text, is_correct })),
        accepted_answers: acceptedAnswers.map(({ answer }) => answer),
        hints: hints.map(({ position, text, points }) => ({ position, text, points })),
      } satisfies QuizExportQuestion
    }),
  )

  return {
    version: 1,
    quiz: { name: quiz.name, description: quiz.description },
    questions: exportedQuestions,
    duel_sets: duelSets.map(({ name, questions }) => ({ name, questions })),
  }
}

export async function replaceQuizFromExport(
  quizId: string,
  importedQuiz: QuizExport,
): Promise<void> {
  const { error } = await supabase.rpc('replace_quiz_from_export', {
    p_quiz_id: quizId,
    p_quiz: importedQuiz,
  })
  if (error) throw error
}

export async function adjustPlayerScore(sessionPlayerId: string, delta: number): Promise<void> {
  const { error } = await supabase.rpc('adjust_session_player_score', {
    p_session_player_id: sessionPlayerId,
    p_delta: delta,
  })
  if (error) throw error
}

export async function bulkCreateQuestions(
  quizId: string,
  startPosition: number,
  count: number,
  type: Question['type'],
  hintPoints: number[],       // for PROGRESSIVE_HINTS: points per hint position
  defaultPoints: number,      // for MULTIPLE_CHOICE / OPEN
  optionCount: number,        // for MULTIPLE_CHOICE
  namePrefix?: string,        // optional label applied to every main question
  withFollowUp?: boolean,     // interleave a FOLLOW_UP after each question
  followUpNamePrefix?: string, // optional label for follow-up questions
  negativePoints?: number,    // for MULTIPLE_CHOICE / OPEN: points deducted on a wrong answer
): Promise<void> {
  // Each slot is 1 position wide normally, 2 wide when follow-ups are interleaved
  const stride = withFollowUp ? 2 : 1

  const { data: questions, error: qErr } = await supabase
    .from('questions')
    .insert(
      Array.from({ length: count }, (_, i) => ({
        quiz_id: quizId,
        position: startPosition + i * stride,
        type,
        text: namePrefix ?? null,
        default_points: type !== 'FOLLOW_UP' && type !== 'PAUSE' && type !== 'SPECIAL' && type !== 'DUEL' ? defaultPoints : null,
        negative_points: type === 'MULTIPLE_CHOICE' || type === 'OPEN' ? (negativePoints ?? 0) : 0,
      })),
    )
    .select()
  if (qErr) throw qErr

  if (type === 'PROGRESSIVE_HINTS' && hintPoints.length > 0) {
    const hintRows = (questions as Question[]).flatMap((q) =>
      hintPoints.map((pts, idx) => ({
        question_id: q.id,
        position: idx + 1,
        text: '',
        points: pts,
      })),
    )
    const { error } = await supabase.from('question_hints').insert(hintRows)
    if (error) throw error
  }

  if (type === 'MULTIPLE_CHOICE' && optionCount > 0) {
    const optionRows = (questions as Question[]).flatMap((q) =>
      Array.from({ length: optionCount }, (_, i) => ({
        question_id: q.id,
        position: i + 1,
        text: '',
        is_correct: false,
      })),
    )
    const { error } = await supabase.from('question_options').insert(optionRows)
    if (error) throw error
  }

  if (withFollowUp) {
    const { error: fuErr } = await supabase
      .from('questions')
      .insert(
        Array.from({ length: count }, (_, i) => ({
          quiz_id: quizId,
          position: startPosition + i * stride + 1,
          type: 'FOLLOW_UP' as Question['type'],
          text: followUpNamePrefix ?? null,
          default_points: null,
        })),
      )
    if (fuErr) throw fuErr
  }
}

/**
 * Makes `rows` the question's only rows. Rows keep their IDs, which players' answers refer to,
 * and removals come last so that a failure never loses anything.
 */
async function replaceRows(
  table: 'question_options' | 'question_hints',
  questionId: string,
  rows: Array<{ id: string }>,
): Promise<void> {
  if (rows.length > 0) {
    const { error } = await supabase.from(table).upsert(rows.map((row) => ({ ...row, question_id: questionId })))
    if (error) throw error
  }
  let removal = supabase.from(table).delete().eq('question_id', questionId)
  if (rows.length > 0) removal = removal.not('id', 'in', `(${rows.map((row) => row.id).join(',')})`)
  const { error } = await removal
  if (error) throw error
}

// ── Question options ───────────────────────────────────────

export async function fetchOptions(questionId: string): Promise<QuestionOption[]> {
  const { data, error } = await supabase
    .from('question_options')
    .select('*')
    .eq('question_id', questionId)
    .order('position')
  if (error) throw error
  return data as QuestionOption[]
}

export async function upsertOptions(
  questionId: string,
  options: Array<Omit<QuestionOption, 'question_id'>>,
): Promise<void> {
  await replaceRows('question_options', questionId, options)
}

// ── Accepted answers ───────────────────────────────────────

import { normalizeAnswer } from '@/shared/lib/utils'

export async function fetchAcceptedAnswers(questionId: string): Promise<AcceptedAnswer[]> {
  const { data, error } = await supabase
    .from('accepted_answers')
    .select('*')
    .eq('question_id', questionId)
  if (error) throw error
  return data as AcceptedAnswer[]
}

export async function upsertAcceptedAnswers(questionId: string, answers: string[]): Promise<void> {
  // Insert before deleting the old rows, so that a failure never loses anything
  const previous = await fetchAcceptedAnswers(questionId)
  if (answers.length > 0) {
    const { error } = await supabase.from('accepted_answers').insert(
      answers.map((a) => ({
        question_id: questionId,
        answer: a,
        normalized_answer: normalizeAnswer(a),
      })),
    )
    if (error) throw error
  }
  if (previous.length > 0) {
    const { error } = await supabase.from('accepted_answers').delete().in('id', previous.map((a) => a.id))
    if (error) throw error
  }
}

// ── Question hints ─────────────────────────────────────────

export async function fetchHints(questionId: string): Promise<QuestionHint[]> {
  const { data, error } = await supabase
    .from('question_hints')
    .select('*')
    .eq('question_id', questionId)
    .order('position')
  if (error) throw error
  return data as QuestionHint[]
}

export async function upsertHints(
  questionId: string,
  hints: Array<Omit<QuestionHint, 'question_id'>>,
): Promise<void> {
  await replaceRows('question_hints', questionId, hints)
}

// ── Duel question sets (A / B / C) ─────────────────────────

export async function fetchDuelSets(quizId: string): Promise<DuelSet[]> {
  const { data, error } = await supabase
    .from('duel_sets')
    .select('id, name, questions:duel_questions(position, text, accepted_answers)')
    .eq('quiz_id', quizId)
    .order('position')
    .order('position', { referencedTable: 'duel_questions' })
  if (error) throw error
  return data as DuelSet[]
}

/** Saves the sets in this order, then deletes the removed ones */
export async function saveDuelSets(quizId: string, sets: DuelSet[], removedIds: string[]): Promise<void> {
  if (sets.length > 0) {
    const { error } = await supabase
      .from('duel_sets')
      .upsert(sets.map(({ id, name }, i) => ({ id, quiz_id: quizId, position: i + 1, name })))
    if (error) throw error

    const { error: questionsError } = await supabase
      .from('duel_questions')
      .upsert(
        sets.flatMap(({ id, questions }) => questions.map((question) => ({ ...question, set_id: id }))),
        { onConflict: 'set_id,position' },
      )
    if (questionsError) throw questionsError
  }
  if (removedIds.length > 0) {
    const { error } = await supabase.from('duel_sets').delete().in('id', removedIds)
    if (error) throw error
  }
}

/** Sets which sets are drawn from when a player is the defender; none means any set */
export async function assignDuelSets(sessionPlayerId: string, setIds: string[]): Promise<void> {
  const { error } = await supabase
    .from('session_players')
    .update({ duel_set_ids: setIds })
    .eq('id', sessionPlayerId)
  if (error) throw error
}

/** Chooses the stake for the attacker, which also draws the question */
export async function stakeDuel(sessionId: string, points: number): Promise<void> {
  const { error } = await supabase.rpc('stake_duel', { p_session_id: sessionId, p_points: points })
  if (error) throw error
}

/** Opens answers; fails if the duel has just changed, e.g. to high-stakes */
export async function startDuel(sessionId: string, variant: number): Promise<void> {
  const { error } = await supabase.rpc('start_duel', { p_session_id: sessionId, p_variant: variant })
  if (error) throw error
}

/** Records whether the attacker answered the quiz master's question right */
export async function closeHighStakes(sessionId: string, isCorrect: boolean): Promise<void> {
  const { error } = await supabase.rpc('close_high_stakes', { p_session_id: sessionId, p_is_correct: isCorrect })
  if (error) throw error
}

/** Closes answers and awards the points for the session's current duel */
export async function closeDuel(sessionId: string): Promise<void> {
  const { error } = await supabase.rpc('close_duel', { p_session_id: sessionId })
  if (error) throw error
}

// ── Sessions ───────────────────────────────────────────────

export async function fetchSession(sessionId: string): Promise<QuizSession> {
  const { data, error } = await supabase
    .from('quiz_sessions')
    .select('*')
    .eq('id', sessionId)
    .single()
  if (error) throw error
  return data as QuizSession
}

export async function fetchSessionByCode(joinCode: string): Promise<QuizSession | null> {
  const { data, error } = await supabase
    .from('quiz_sessions')
    .select('*')
    .eq('join_code', joinCode)
    .single()
  if (error) return null
  return data as QuizSession
}

export async function fetchSessionsForQuiz(quizId: string): Promise<QuizSession[]> {
  const { data, error } = await supabase
    .from('quiz_sessions')
    .select('*')
    .eq('quiz_id', quizId)
    .order('created_at', { ascending: false })
  if (error) throw error
  return data as QuizSession[]
}

export async function createSession(quizId: string, joinCode: string): Promise<QuizSession> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')
  const { data, error } = await supabase
    .from('quiz_sessions')
    .insert({ quiz_id: quizId, host_user_id: user.id, join_code: joinCode })
    .select()
    .single()
  if (error) throw error
  return data as QuizSession
}

export async function updateSession(
  sessionId: string,
  updates: Partial<Pick<QuizSession, 'status' | 'current_question_id' | 'current_hint_index' | 'current_question_started_at' | 'accepting_answers' | 'duel_state' | 'high_stakes_set_ids' | 'started_at' | 'finished_at'>>,
): Promise<void> {
  const { error } = await supabase
    .from('quiz_sessions')
    .update(updates)
    .eq('id', sessionId)
  if (error) throw error
}

/** Also deletes the session's players and answers */
export async function deleteSession(sessionId: string): Promise<void> {
  const { data, error } = await supabase
    .from('quiz_sessions')
    .delete()
    .eq('id', sessionId)
    .select('id')
  if (error) throw error
  // RLS filters rows silently instead of raising an error
  if (!data?.length) throw new Error('Session was not deleted')
}

export async function setSessionFeatured(sessionId: string, featured: boolean): Promise<void> {
  const { error } = await supabase
    .from('quiz_sessions')
    .update({ is_featured: featured })
    .eq('id', sessionId)
  if (error) throw error
}

export async function fetchFeaturedSessions(): Promise<FeaturedSession[]> {
  const { data, error } = await supabase.rpc('get_featured_sessions')
  if (error) throw error
  return (data ?? []).map((s: any) => ({
    id: s.id,
    quiz_id: s.quiz_id,
    quiz_name: s.quiz_name,
    created_at: s.created_at,
    winner_display_name: s.winner_display_name ?? null,
    winner_avatar_url: s.winner_avatar_url ?? null,
    winner_score: s.winner_score ?? null,
  })) satisfies FeaturedSession[]
}

// ── Session players ────────────────────────────────────────

export async function fetchSessionPlayers(sessionId: string): Promise<SessionPlayer[]> {
  const { data, error } = await supabase
    .from('session_players')
    .select('*, player_profiles(avatar_url)')
    .eq('session_id', sessionId)
    .order('score', { ascending: false })
  if (error) throw error
  return (data ?? []).map((p: any) => ({
    id: p.id,
    session_id: p.session_id,
    player_profile_id: p.player_profile_id,
    display_name: p.display_name,
    score: p.score,
    duel_set_ids: p.duel_set_ids,
    bonus_points: p.bonus_points ?? 0,
    joined_at: p.joined_at,
    avatar_url: p.player_profiles?.avatar_url ?? null,
  })) as SessionPlayer[]
}

// ── Answers ────────────────────────────────────────────────

export async function fetchAnswersForSession(sessionId: string): Promise<Answer[]> {
  const { data, error } = await supabase.rpc('get_session_answers', { p_session_id: sessionId })
  if (error) throw error
  return data as Answer[]
}

export interface SessionSpeedEntry {
  session_player_id: string
  avg_seconds: number
  answer_count: number
}

/** Public (no-auth) per-player average time-to-correct-answer for a session. */
export async function fetchSessionSpeedLeaderboard(sessionId: string): Promise<SessionSpeedEntry[]> {
  const { data, error } = await supabase.rpc('get_session_speed_leaderboard', { p_session_id: sessionId })
  if (error) throw error
  return (data ?? []).map((row: SessionSpeedEntry) => ({
    session_player_id: row.session_player_id,
    avg_seconds: Number(row.avg_seconds),
    answer_count: row.answer_count,
  }))
}

export async function fetchAnswersForQuestion(
  sessionId: string,
  questionId: string,
): Promise<Answer[]> {
  const { data, error } = await supabase
    .from('answers')
    .select('*')
    .eq('session_id', sessionId)
    .eq('question_id', questionId)
  if (error) throw error
  return data as Answer[]
}
