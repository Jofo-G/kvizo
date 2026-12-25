import { Button } from '@/shared/components/Button'
import { Card } from '@/shared/components/Card'
import { DuelChoice } from '@/shared/components/DuelChoice'
import { DuelVersus } from '@/shared/components/DuelVersus'
import { DuelWheel } from '@/shared/components/DuelWheel'
import { useDuelSpin } from '@/shared/hooks/useDuelSpin'
import { attackerStake, blockedDuelVariants, duelLetter, duelSetLabel, duelTitle, getDuel, usedDuelVariants, visibleDuelists } from '@/shared/lib/questions'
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
  onChooseSet: (setId: string) => Promise<void>
  onStart: (variant: number) => Promise<void>
  onHighStakesResult: (isCorrect: boolean) => Promise<void>
}

export function DuelPanel({ session, players, sets, setsFailed, onRetrySets, onUpdate, onChooseSet, onStart, onHighStakesResult }: Props) {
  const duel: DuelState = getDuel(session) ?? {
    question_id: session.current_question_id!,
    duelist_ids: [],
    points: null,
    set_id: null,
    needs_set: false,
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
  const defender = players.find((p) => p.id === duel.duelist_ids[1])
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

  /** The set a player gets as the defender: their own, or the only one there is */
  function setFor(playerId: string): Pick<DuelState, 'set_id' | 'needs_set'> {
    const assignedId = players.find((p) => p.id === playerId)?.duel_set_id
    const set = sets?.find((s) => s.id === assignedId) ?? (sets?.length === 1 ? sets[0] : undefined)
    // Without any sets the host reads out questions of their own
    return { set_id: set?.id ?? null, needs_set: !set && !!sets?.length }
  }

  /** The first player to join is the attacker, the second the defender */
  function add(playerId: string, spin: DuelSpin | null) {
    return onUpdate({
      ...duel,
      duelist_ids: [...duel.duelist_ids, playerId],
      ...(duel.duelist_ids.length === 1 && setFor(playerId)),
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
        // The set depends on the defender, so it survives a new attacker
        ...(slot === 1 && setFor(spin.winner_id)),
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

        {!started && players.length >= 2 && duel.duelist_ids.length < 2 && !spinning && !sets && (
          <p className="text-center text-sm text-[#9d8a5e]">
            {setsFailed ? (
              <>
                Could not load the duel questions.{' '}
                <button type="button" onClick={onRetrySets} className="underline underline-offset-2 hover:text-[#c8a84b]">
                  Try again
                </button>
              </>
            ) : 'Loading…'}
          </p>
        )}

        {!started && players.length >= 2 && duel.duelist_ids.length < 2 && !spinning && sets && (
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

        {!started && ready && !duel.variant && !duel.high_stakes && !!sets && sets.length > 1 && (
          <div className="flex flex-col gap-3">
            <p className={`text-center ${duel.needs_set ? 'text-[#e8d5a0]' : 'text-sm text-[#9d8a5e]'}`}>
              {duel.needs_set
                ? `Which questions does ${defender?.display_name ?? 'the defender'} get?`
                : `Questions for ${defender?.display_name ?? 'the defender'}. Tap another set to change it.`}
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {sets.map((set, i) => {
                const selected = set.id === duel.set_id
                const used = usedDuelVariants(session, set.id)
                return (
                  <button
                    key={set.id}
                    type="button"
                    aria-pressed={selected}
                    disabled={busy}
                    onClick={() => run(() => onChooseSet(set.id))}
                    className={`min-w-0 break-words rounded border px-3 py-3 font-semibold transition-colors disabled:opacity-50 ${
                      selected
                        ? 'border-[#f0c040] bg-[#2a1f08] text-[#f0c040]'
                        : 'border-[#7a5c1c] bg-[#0c0f18] text-[#e8d5a0] hover:border-[#c8a84b] hover:text-[#c8a84b]'
                    }`}
                  >
                    {duelSetLabel(set.name, i)}
                    {used.length > 0 && (
                      <span className="block text-xs font-normal text-[#9d8a5e]">
                        {used.map(duelLetter).join(', ')} used
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {!started && ready && !duel.points && (
          <div className="flex flex-col gap-3">
            <p className="text-center text-sm text-[#9d8a5e]">
              The attacker is choosing the points on their phone. You can also choose here.
            </p>
            <DuelChoice label={String} disabled={busy} onChoose={(points) => run(() => onUpdate({ ...duel, points }))} />
          </div>
        )}

        {!started && ready && duel.points && !duel.needs_set && !duel.variant && !duel.high_stakes && (
          <div className="flex flex-col gap-3">
            <p className="text-center text-sm text-[#9d8a5e]">
              The defender is picking a question on their phone. You can also pick here.
            </p>
            <DuelChoice label={duelLetter} disabled={busy} blocked={blockedDuelVariants(session, duel.set_id)} onChoose={(variant) => run(() => onUpdate({ ...duel, variant }))} />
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
                <p className="text-xs uppercase tracking-wider text-[#9d8a5e]">
                  {sets!.length > 1 && `${duelSetLabel(chosenSet!.name, sets!.indexOf(chosenSet!))} · `}Question {duelLetter(duel.variant)}
                </p>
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

        {!started && !!duel.points && !duel.high_stakes && attacker && (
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
                disabled={busy || !sets}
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
            onClick={() => run(() => onUpdate({ ...duel, duelist_ids: [], points: null, set_id: null, needs_set: false, variant: null, high_stakes: false, spin: null }))}
          >
            <RotateCcw className="h-4 w-4" /> Choose again
          </Button>
        )}

        {error && <p className="text-center text-sm text-red-400">{error}</p>}
      </div>
    </Card>
  )
}
