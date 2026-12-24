import { Button } from '@/shared/components/Button'
import { Card } from '@/shared/components/Card'
import { DuelChoice } from '@/shared/components/DuelChoice'
import { DuelVersus } from '@/shared/components/DuelVersus'
import { DuelWheel } from '@/shared/components/DuelWheel'
import { useDuelSpin } from '@/shared/hooks/useDuelSpin'
import { attackerStake, duelLetter, duelTitle, getDuel, visibleDuelists } from '@/shared/lib/questions'
import type { DuelSpin, DuelState, QuizSession, SessionPlayer } from '@/shared/types'
import { useQuery } from '@tanstack/react-query'
import { Dices, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { fetchDuelQuestions } from '../../quizzes/api/quizApi'

/** Decide a spin's result now, so every client's wheel lands on the same player */
function createSpin(candidates: SessionPlayer[]): DuelSpin {
  return {
    winner_id: candidates[Math.floor(Math.random() * candidates.length)].id,
    candidate_ids: candidates.map((p) => p.id),
    // Stay clear of the segment edges so the result is never ambiguous
    offset: (Math.random() - 0.5) * 0.8,
    started_at: new Date().toISOString(),
  }
}

interface Props {
  session: QuizSession
  players: SessionPlayer[]
  onUpdate: (duel: DuelState) => Promise<void>
  onStart: (variant: number) => Promise<void>
  onHighStakesResult: (isCorrect: boolean) => Promise<void>
}

export function DuelPanel({ session, players, onUpdate, onStart, onHighStakesResult }: Props) {
  const duel: DuelState = getDuel(session) ?? {
    question_id: session.current_question_id!,
    duelist_ids: [],
    points: null,
    variant: null,
    high_stakes: false,
    started: false,
    spin: null,
  }
  const spinning = useDuelSpin(duel.spin)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const { data: duelQuestions } = useQuery({
    queryKey: ['duel_questions', duel.question_id],
    queryFn: () => fetchDuelQuestions(duel.question_id),
  })
  const chosenQuestion = duelQuestions?.find((q) => q.position === duel.variant)

  const attacker = players.find((p) => p.id === duel.duelist_ids[0])
  const started = duel.started
  const ready = duel.duelist_ids.length === 2 && !spinning
  const candidates = players
    .filter((p) => !duel.duelist_ids.includes(p.id))
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
  const visibleIds = visibleDuelists(duel, spinning)
  const nextRole = duel.duelist_ids.length === 0 ? 'attacker' : 'defender'

  async function run(action: () => Promise<void>) {
    setError('')
    setBusy(true)
    try {
      await action()
    } catch (err) {
      setError((err as { message?: string }).message ?? 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  function pick(playerId: string) {
    return run(() => onUpdate({ ...duel, duelist_ids: [...duel.duelist_ids, playerId], spin: null }))
  }

  function spinWheel() {
    const spin = createSpin(candidates)
    return run(() =>
      onUpdate({ ...duel, duelist_ids: [...duel.duelist_ids, spin.winner_id], spin }),
    )
  }

  // A re-roll always lands on someone new, so it needs a player outside the duel
  function reroll(slot: number) {
    const spin = createSpin(candidates)
    return run(() =>
      onUpdate({
        ...duel,
        duelist_ids: duel.duelist_ids.map((id, i) => (i === slot ? spin.winner_id : id)),
        points: null,
        variant: null,
        high_stakes: false,
        spin,
      }),
    )
  }

  return (
    <Card>
      <h3 className="mb-4 text-lg font-semibold text-[#c8a84b]" style={{ fontFamily: 'Cinzel, serif' }}>
        {duelTitle(duel)}
      </h3>
      <div className="flex flex-col gap-5">
        <DuelVersus duelistIds={visibleIds} players={players} highStakes={duel.high_stakes} />

        {!duel.points && duel.spin && (
          <DuelWheel spin={duel.spin} players={players} spinning={spinning} />
        )}

        {!started && players.length < 2 && (
          <p className="text-center text-sm text-[#9d8a5e]">A duel needs at least two players.</p>
        )}

        {!started && players.length >= 2 && duel.duelist_ids.length < 2 && !spinning && (
          <>
            <Button size="lg" className="w-full" disabled={busy} onClick={spinWheel}>
              Spin for the {nextRole}
            </Button>
            <div>
              <p className="mb-2 text-center text-sm text-[#9d8a5e]">or pick the {nextRole}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {candidates.map((p) => (
                  <button
                    key={p.id}
                    disabled={busy}
                    onClick={() => pick(p.id)}
                    className="truncate rounded border border-[#7a5c1c] bg-[#0c0f18] px-3 py-3 font-semibold text-[#e8d5a0] transition-colors hover:border-[#c8a84b] hover:text-[#c8a84b] disabled:opacity-50"
                  >
                    {p.display_name}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {!started && ready && !duel.points && (
          <div className="flex flex-col gap-3">
            <p className="text-center text-sm text-[#9d8a5e]">
              The attacker is choosing the points on their phone. You can also choose here.
            </p>
            <DuelChoice label={String} disabled={busy} onChoose={(points) => run(() => onUpdate({ ...duel, points }))} />
          </div>
        )}

        {!started && ready && duel.points && !duel.variant && !duel.high_stakes && (
          <div className="flex flex-col gap-3">
            <p className="text-center text-sm text-[#9d8a5e]">
              The defender is picking a question on their phone. You can also pick here.
            </p>
            <DuelChoice label={duelLetter} disabled={busy} onChoose={(variant) => run(() => onUpdate({ ...duel, variant }))} />
          </div>
        )}

        {duel.high_stakes && !started && (
          <div className="flex flex-col gap-3">
            <p className="text-center text-[#e8d5a0]">
              Ask {attacker?.display_name ?? 'the attacker'} your own question out loud. Did they get it right?
            </p>
            <div className="flex gap-3">
              <Button size="lg" className="flex-1" disabled={busy} onClick={() => run(() => onHighStakesResult(true))}>
                Correct +{attackerStake(duel)}
              </Button>
              <Button variant="danger" size="lg" className="flex-1" disabled={busy} onClick={() => run(() => onHighStakesResult(false))}>
                Wrong −{attackerStake(duel)}
              </Button>
            </div>
          </div>
        )}

        {duel.variant && (
          <div className="rounded border border-[#7a5c1c] bg-[#0c0f18] px-4 py-3">
            {chosenQuestion?.text ? (
              <>
                <p className="text-xs uppercase tracking-wider text-[#9d8a5e]">Question {duelLetter(duel.variant)}</p>
                <p className="mt-1 text-xl font-bold text-[#e8d5a0]">{chosenQuestion.text}</p>
              </>
            ) : (
              <p className="text-center text-xl font-bold text-[#e8d5a0]">Question {duelLetter(duel.variant)}</p>
            )}
            {!!chosenQuestion?.accepted_answers.length && (
              <p className="mt-2 text-sm text-[#9d8a5e]">Answer: {chosenQuestion.accepted_answers.join(' / ')}</p>
            )}
          </div>
        )}

        {!started && !!duel.points && !duel.high_stakes && attacker && !attacker.high_stakes_used && (
          <p className="text-center text-sm text-[#9d8a5e]">
            🔥 {attacker.display_name} can still go High-stakes on their phone.
          </p>
        )}

        {!started && duel.variant && (
          <Button
            size="lg"
            className="w-full"
            disabled={busy}
            onClick={() => run(() => onStart(duel.variant!))}
          >
            Open answers
          </Button>
        )}

        {!started && duel.duelist_ids.length > 0 && !spinning && candidates.length > 0 && (
          <div className="flex gap-3">
            {(duel.high_stakes ? duel.duelist_ids.slice(0, 1) : duel.duelist_ids).map((id, slot) => (
              <Button
                key={id}
                variant="secondary"
                className="flex-1 gap-2"
                disabled={busy}
                onClick={() => reroll(slot)}
              >
                <Dices className="h-4 w-4 shrink-0" /> Re-roll {slot === 0 ? 'attacker' : 'defender'}
              </Button>
            ))}
          </div>
        )}

        {!started && duel.duelist_ids.length > 0 && !spinning && (
          <Button
            variant="ghost"
            className="gap-2 self-center"
            disabled={busy}
            onClick={() => run(() => onUpdate({ ...duel, duelist_ids: [], points: null, variant: null, high_stakes: false, spin: null }))}
          >
            <RotateCcw className="h-4 w-4" /> Choose again
          </Button>
        )}

        {error && <p className="text-center text-sm text-red-400">{error}</p>}
      </div>
    </Card>
  )
}
