import { supabase } from '@/supabase/client'
import type { DuelState, QuizSession, SessionPlayer } from '@/shared/types'
import { assignDuelSets as saveDuelSets, closeDuel, closeHighStakes as saveHighStakes, fetchSession, fetchSessionPlayers, stakeDuel as saveDuelStake, startDuel as openDuel, updateSession } from '../../quizzes/api/quizApi'
import { broadcastEvent, subscribeToSession } from '../../sessions/api/realtimeApi'
import { useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'

export function useHostSession(sessionId: string) {
  const [session, setSession] = useState<QuizSession | null>(null)
  const [players, setPlayers] = useState<SessionPlayer[]>([])
  const [loading, setLoading] = useState(true)
  const channelRef = useRef<RealtimeChannel | null>(null)

  async function reload() {
    const [s, p] = await Promise.all([
      fetchSession(sessionId),
      fetchSessionPlayers(sessionId),
    ])
    setSession(s)
    setPlayers(p)
  }

  useEffect(() => {
    reload().finally(() => setLoading(false))

    channelRef.current = subscribeToSession(sessionId, () => {
      reload()
    })

    // Listen to DB changes for real-time player joins
    // (requires: alter publication supabase_realtime add table public.session_players)
    const dbChannel = supabase
      .channel(`db-session-players:${sessionId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'session_players', filter: `session_id=eq.${sessionId}` },
        () => reload(),
      )
      .subscribe()

    // Polling fallback: re-fetch every 3s during lobby/running
    const poll = setInterval(() => reload(), 3000)

    return () => {
      channelRef.current?.unsubscribe()
      dbChannel.unsubscribe()
      clearInterval(poll)
    }
  }, [sessionId])

  async function startQuiz(firstQuestionId: string, acceptAnswers = true) {
    await updateSession(sessionId, {
      status: 'RUNNING',
      started_at: new Date().toISOString(),
      current_question_id: firstQuestionId,
      current_hint_index: 0,
      current_question_started_at: new Date().toISOString(),
      accepting_answers: acceptAnswers,
    })
    await broadcastEvent(sessionId, { type: 'SESSION_STARTED' })
    await broadcastEvent(sessionId, { type: 'QUESTION_STARTED', questionId: firstQuestionId })
    await reload()
  }

  async function startQuestion(questionId: string, acceptAnswers = true) {
    await updateSession(sessionId, {
      current_question_id: questionId,
      current_hint_index: 0,
      current_question_started_at: new Date().toISOString(),
      accepting_answers: acceptAnswers,
    })
    await broadcastEvent(sessionId, { type: 'QUESTION_STARTED', questionId })
    await reload()
  }

  async function revealNextHint() {
    if (!session) return
    const nextIdx = (session.current_hint_index ?? 1) + 1
    await updateSession(sessionId, { current_hint_index: nextIdx })
    await broadcastEvent(sessionId, {
      type: 'HINT_REVEALED',
      questionId: session.current_question_id,
      hintIndex: nextIdx,
    })
    await reload()
  }

  /** Update the duelist selection; every client re-renders (and spins) from it */
  async function updateDuel(duel: DuelState) {
    await updateSession(sessionId, { duel_state: duel })
    await broadcastEvent(sessionId, { type: 'DUEL_UPDATED' })
    await reload()
  }

  /** Decide which sets are drawn from when a player is the defender */
  async function assignDuelSets(sessionPlayerId: string, setIds: string[]) {
    await saveDuelSets(sessionPlayerId, setIds)
    await reload()
  }

  /** Decide which sets High-stakes draws from */
  async function assignHighStakesSets(setIds: string[]) {
    await updateSession(sessionId, { high_stakes_set_ids: setIds })
    await reload()
  }

  /** Choose the stake for the attacker, which also draws the question */
  async function stakeDuel(points: number) {
    try {
      await saveDuelStake(sessionId, points)
      await broadcastEvent(sessionId, { type: 'DUEL_UPDATED' })
    } finally {
      // Also on failure: the attacker may have been faster
      await reload()
    }
  }

  /** Open answers for the two duelists on the drawn question */
  async function startDuel(variant: number) {
    try {
      await openDuel(sessionId, variant)
      await broadcastEvent(sessionId, { type: 'DUEL_UPDATED' })
    } finally {
      // Also on failure: the attacker may have switched to high-stakes
      await reload()
    }
  }

  async function closeHighStakes(isCorrect: boolean) {
    await saveHighStakes(sessionId, isCorrect)
    await broadcastEvent(sessionId, { type: 'DUEL_UPDATED' })
    await reload()
  }

  async function closeAnswers(isDuel = false) {
    if (!session) return
    // A duel is scored as a whole once both answers are in
    if (isDuel) await closeDuel(sessionId)
    else await updateSession(sessionId, { accepting_answers: false })
    await broadcastEvent(sessionId, {
      type: 'QUESTION_CLOSED',
      questionId: session.current_question_id,
    })
    await reload()
  }

  async function reopenAnswers() {
    if (!session) return
    await updateSession(sessionId, { accepting_answers: true })
    await broadcastEvent(sessionId, {
      type: 'ANSWERS_REOPENED',
      questionId: session.current_question_id,
    })
    await reload()
  }

  async function finishSession() {
    await updateSession(sessionId, {
      status: 'FINISHED',
      finished_at: new Date().toISOString(),
      accepting_answers: false,
    })
    await broadcastEvent(sessionId, { type: 'SESSION_FINISHED' })
    await reload()
  }

  async function refreshLeaderboard() {
    await reload()
    await broadcastEvent(sessionId, { type: 'SCOREBOARD_UPDATED' })
  }

  return {
    session,
    players,
    loading,
    reload,
    startQuiz,
    startQuestion,
    revealNextHint,
    updateDuel,
    assignDuelSets,
    assignHighStakesSets,
    stakeDuel,
    startDuel,
    closeHighStakes,
    closeAnswers,
    reopenAnswers,
    finishSession,
    refreshLeaderboard,
  }
}
