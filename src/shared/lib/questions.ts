import type { DuelState, QuestionType, QuizSession } from '@/shared/types'

/** Whether players can answer as soon as the host moves to a question of this type */
export function opensOnStart(type: QuestionType): boolean {
  return type === 'MULTIPLE_CHOICE' || type === 'OPEN' || type === 'PROGRESSIVE_HINTS'
}

export const DUEL_CHOICES = [1, 2, 3] as const

/** 1-3 → A-C */
export function duelLetter(variant: number): string {
  return String.fromCharCode(64 + variant)
}

/** Unnamed sets are called by their place in the list */
export function duelSetLabel(name: string, index: number): string {
  return name.trim() || `Set ${index + 1}`
}

/** Questions (1-3) of a set that were already played in this session */
export function usedDuelVariants(session: QuizSession, setId: string | null): number[] {
  return DUEL_CHOICES.filter((variant) => session.duel_used.includes(`${setId}:${variant}`))
}

/** Questions the defender should not pick; once all are used up, they are free again */
export function blockedDuelVariants(session: QuizSession, setId: string | null): number[] {
  const used = usedDuelVariants(session, setId)
  return used.length < DUEL_CHOICES.length ? used : []
}

/** Attacker and defender IDs, with the one the wheel is still deciding left blank */
export function visibleDuelists(duel: DuelState | null, spinning: boolean): string[] {
  const ids = duel?.duelist_ids ?? []
  return spinning ? ids.map((id) => (id === duel?.spin?.winner_id ? '' : id)) : ids
}

/** 2 → +2, -1 → −1, 0 → 0 */
export function formatSigned(points: number): string {
  const sign = points > 0 ? '+' : points < 0 ? '−' : ''
  return `${sign}${Math.abs(points)}`
}

export function formatPoints(points: number): string {
  return `${formatSigned(points)} ${Math.abs(points) === 1 ? 'point' : 'points'}`
}

/** Points the attacker wins or loses; tripled in high-stakes */
export function attackerStake(duel: DuelState): number {
  return (duel.points ?? 0) * (duel.high_stakes ? 3 : 1)
}

export function duelTitle(duel: DuelState | null): string {
  if (!duel?.points) return '⚔ Duel'
  const stake = attackerStake(duel)
  return `${duel.high_stakes ? '🔥 High-stakes' : '⚔ Duel'} — ${stake} ${stake === 1 ? 'point' : 'points'}`
}

/** Duel state for the current question, ignoring leftovers from an earlier duel */
export function getDuel(session: QuizSession): DuelState | null {
  const duel = session.duel_state
  if (!duel || duel.question_id !== session.current_question_id) return null
  // Duels begun before High-stakes or question sets existed do not have these
  return {
    ...duel,
    high_stakes: duel.high_stakes ?? false,
    set_id: duel.set_id ?? null,
    needs_set: duel.needs_set ?? false,
  }
}
