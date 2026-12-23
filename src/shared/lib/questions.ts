import type { DuelState, QuestionType, QuizSession } from '@/shared/types'

/** Whether players can answer as soon as the host moves to a question of this type */
export function opensOnStart(type: QuestionType): boolean {
  return type === 'MULTIPLE_CHOICE' || type === 'OPEN' || type === 'PROGRESSIVE_HINTS'
}

/** Duel state for the current question, ignoring leftovers from an earlier duel */
export function getDuel(session: QuizSession): DuelState | null {
  const duel = session.duel_state
  return duel && duel.question_id === session.current_question_id ? duel : null
}
