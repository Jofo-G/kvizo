import { Button } from '@/shared/components/Button'
import { Card } from '@/shared/components/Card'
import { DuelVersus } from '@/shared/components/DuelVersus'
import { DuelWheel } from '@/shared/components/DuelWheel'
import { useDuelSpin } from '@/shared/hooks/useDuelSpin'
import { getDuel } from '@/shared/lib/questions'
import type { DuelSpin, DuelState, QuizSession, SessionPlayer } from '@/shared/types'
import { RotateCcw } from 'lucide-react'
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
  onUpdate: (duel: DuelState) => Promise<void>
  onStart: (duel: DuelState) => Promise<void>
}

export function DuelPanel({ session, players, onUpdate, onStart }: Props) {
  const duel: DuelState = getDuel(session) ?? {
    question_id: session.current_question_id!,
    duelist_ids: [],
    points: null,
    spin: null,
  }
  const spinning = useDuelSpin(duel.spin)
  const [pointsInput, setPointsInput] = useState('1')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const started = duel.points !== null
  const ready = duel.duelist_ids.length === 2 && !spinning
  const candidates = players
    .filter((p) => !duel.duelist_ids.includes(p.id))
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
  const visibleIds = spinning ? duel.duelist_ids.slice(0, -1) : duel.duelist_ids
  const points = Number(pointsInput)
  const validPoints = Number.isInteger(points) && points > 0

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

  return (
    <Card>
      <h3 className="mb-4 text-lg font-semibold text-[#c8a84b]" style={{ fontFamily: 'Cinzel, serif' }}>
        ⚔ Duel{started && ` — ${duel.points} ${duel.points === 1 ? 'point' : 'points'}`}
      </h3>
      <div className="flex flex-col gap-5">
        <DuelVersus duelistIds={visibleIds} players={players} />

        {!started && duel.spin && (
          <DuelWheel spin={duel.spin} players={players} spinning={spinning} />
        )}

        {!started && players.length < 2 && (
          <p className="text-center text-sm text-[#9d8a5e]">A duel needs at least two players.</p>
        )}

        {!started && players.length >= 2 && duel.duelist_ids.length < 2 && !spinning && (
          <>
            <Button size="lg" className="w-full" disabled={busy} onClick={spinWheel}>
              Spin for duelist {duel.duelist_ids.length + 1}
            </Button>
            <div>
              <p className="mb-2 text-center text-sm text-[#9d8a5e]">or pick a player</p>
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

        {!started && ready && (
          <div className="flex flex-col gap-3">
            <label className="flex items-center justify-center gap-3 text-sm text-[#9d8a5e]">
              Points for a correct answer
              <input
                type="number"
                min={1}
                value={pointsInput}
                onChange={(e) => setPointsInput(e.target.value)}
                className="w-20 rounded border border-[#7a5c1c] bg-[#080a10] px-2 py-2 text-center text-lg text-[#e8d5a0] outline-none transition-colors focus:border-[#c8a84b]"
              />
            </label>
            <Button
              size="lg"
              className="w-full"
              disabled={busy || !validPoints}
              onClick={() => run(() => onStart({ ...duel, points }))}
            >
              Start duel
            </Button>
          </div>
        )}

        {!started && duel.duelist_ids.length > 0 && !spinning && (
          <Button
            variant="ghost"
            className="gap-2 self-center"
            disabled={busy}
            onClick={() => run(() => onUpdate({ ...duel, duelist_ids: [], spin: null }))}
          >
            <RotateCcw className="h-4 w-4" /> Choose again
          </Button>
        )}

        {error && <p className="text-center text-sm text-red-400">{error}</p>}
      </div>
    </Card>
  )
}
