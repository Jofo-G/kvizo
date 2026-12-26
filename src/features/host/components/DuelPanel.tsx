import { Button } from '@/shared/components/Button'
import { Card } from '@/shared/components/Card'
import { DuelStakeChoice } from '@/shared/components/DuelStakeChoice'
import { DuelVersus } from '@/shared/components/DuelVersus'
import { DuelWheel } from '@/shared/components/DuelWheel'
import { useDuelSpin } from '@/shared/hooks/useDuelSpin'
import { attackerStake, duelSetLabel, duelTitle, getDuel, visibleDuelists } from '@/shared/lib/questions'
import type { DuelSet, DuelSpin, DuelState, QuizSession, SessionPlayer } from '@/shared/types'
import { Dices, RotateCcw } from 'lucide-react'
import { useState } from 'react'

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
  /** The quiz's question sets; undefined until loaded */
  sets: DuelSet[] | undefined
  setsFailed: boolean
  onRetrySets: () => void
  onUpdate: (duel: DuelState) => Promise<void>
  onStake: (points: number) => Promise<void>
  onStart: (variant: number) => Promise<void>
  onHighStakesResult: (isCorrect: boolean) => Promise<void>
}

export function DuelPanel({ session, players, sets, setsFailed, onRetrySets, onUpdate, onStake, onStart, onHighStakesResult }: Props) {
  const duel: DuelState = getDuel(session) ?? {
    question_id: session.current_question_id!,
    duelist_ids: [],
    points: null,
    set_id: null,
    variant: null,
    high_stakes: false,
    started: false,
    spin: null,
  }
  const spinning = useDuelSpin(duel.spin)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const chosenSet = sets?.find((s) => s.id === duel.set_id)
  const chosenQuestion = chosenSet?.questions.find((q) => q.position === duel.variant)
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

  /** The first player to join is the attacker, the second the defender */
  function add(playerId: string, spin: DuelSpin | null) {
    return onUpdate({
      ...duel,
      duelist_ids: [...duel.duelist_ids, playerId],
      spin,
    })
  }

  function pick(playerId: string) {
    return run(() => add(playerId, null))
  }

  function spinWheel() {
    const spin = createSpin(candidates)
    return run(() => add(spin.winner_id, spin))
  }

  // A re-roll always lands on someone new, so it needs a player outside the duel
  function reroll(slot: number) {
    const spin = createSpin(candidates)
    return run(() =>
      onUpdate({
        ...duel,
        duelist_ids: duel.duelist_ids.map((id, i) => (i === slot ? spin.winner_id : id)),
        points: null,
        set_id: null,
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
            <DuelStakeChoice disabled={busy} onChoose={(points) => run(() => onStake(points))} />
          </div>
        )}

        {duel.high_stakes && !started && (
          <div className="flex flex-col gap-3">
            <p className="text-center text-[#e8d5a0]">
              {duel.variant
                ? `Read the question below out loud to ${attacker?.display_name ?? 'the attacker'}; players do not see it.`
                : `Ask ${attacker?.display_name ?? 'the attacker'} your own question out loud.`}{' '}
              Did they get it right?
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
            {chosenQuestion ? (
              <>
                <p className="text-xs uppercase tracking-wider text-[#9d8a5e]">
                  {duelSetLabel(chosenSet!.name, sets!.indexOf(chosenSet!))}
                </p>
                <p className="mt-1 text-xl font-bold text-[#e8d5a0]">{chosenQuestion.text || 'Ask your own question'}</p>
                {chosenQuestion.accepted_answers.length > 0 && (
                  <p className="mt-2 text-sm text-[#9d8a5e]">Answer: {chosenQuestion.accepted_answers.join(' / ')}</p>
                )}
              </>
            ) : !duel.set_id ? (
              <p className="text-center text-[#e8d5a0]">This quiz has no duel questions. Ask your own question out loud.</p>
            ) : !sets && !setsFailed ? (
              <p className="text-center text-sm text-[#9d8a5e]">Loading…</p>
            ) : (
              <p className="text-center text-sm text-[#9d8a5e]">
                Could not load the question.{' '}
                <button type="button" onClick={onRetrySets} className="underline underline-offset-2 hover:text-[#c8a84b]">
                  Try again
                </button>
              </p>
            )}
          </div>
        )}

        {!started && !duel.high_stakes && chosenQuestion?.text && (
          <p className="text-center text-sm text-[#9d8a5e]">Players do not see the question yet.</p>
        )}

        {!started && !!duel.points && !duel.high_stakes && attacker && (
          <p className="text-center text-sm text-[#9d8a5e]">
            🔥 {attacker.display_name} can still go High-stakes on their phone.
          </p>
        )}

        {!started && !duel.high_stakes && duel.variant && (
          <Button
            size="lg"
            className="w-full"
            disabled={busy}
            onClick={() => run(() => onStart(duel.variant!))}
          >
            {chosenQuestion?.text ? 'Show question & open answers' : 'Open answers'}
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
            onClick={() => run(() => onUpdate({ ...duel, duelist_ids: [], points: null, set_id: null, variant: null, high_stakes: false, spin: null }))}
          >
            <RotateCcw className="h-4 w-4" /> Choose again
          </Button>
        )}

        {error && <p className="text-center text-sm text-red-400">{error}</p>}
      </div>
    </Card>
  )
}
