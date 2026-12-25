import { Button } from '@/shared/components/Button'
import { Card } from '@/shared/components/Card'
import { ConfirmDialog } from '@/shared/components/ConfirmDialog'
import { DuelChoice } from '@/shared/components/DuelChoice'
import { DuelVersus } from '@/shared/components/DuelVersus'
import { DuelWheel } from '@/shared/components/DuelWheel'
import { useDuelSpin } from '@/shared/hooks/useDuelSpin'
import { attackerStake, blockedDuelVariants, duelLetter, duelTitle, getDuel, visibleDuelists } from '@/shared/lib/questions'
import type { DuelState, QuizSession, SessionPlayer } from '@/shared/types'
import { useState } from 'react'

interface Props {
  session: QuizSession
  players: SessionPlayer[]
  myPlayer: SessionPlayer
  onChoose: (value: number) => Promise<void>
  onHighStakes: () => Promise<void>
}

function getStatus(duel: DuelState | null, visibleIds: string[], myId: string, accepting: boolean): string {
  const [attacker, defender] = visibleIds
  if (!attacker) return 'Choosing the attacker…'
  if (!defender) return attacker === myId ? 'You are the attacker! Choosing the defender…' : 'Choosing the defender…'
  if (!duel?.points) return attacker === myId ? 'How many points do you stake?' : 'The attacker is choosing the points…'
  if (duel.high_stakes) {
    if (duel.started) return 'The duel is over'
    return attacker === myId ? 'The quiz master asks you a question — answer out loud' : 'The attacker takes on the quiz master!'
  }
  if (duel.needs_set) return 'The host is choosing the questions…'
  if (!duel.variant) return defender === myId ? 'Pick a question' : 'The defender is picking a question…'
  if (!duel.started) return `Question ${duelLetter(duel.variant)} — listen to the host`
  if (!accepting) return 'The duel is over'
  return visibleIds.includes(myId) ? 'Answer now!' : 'The duel is on…'
}

/** What every player sees during a duel; the duelists' answer form is rendered separately */
export function PlayerDuelView({ session, players, myPlayer, onChoose, onHighStakes }: Props) {
  const duel = getDuel(session)
  const spinning = useDuelSpin(duel?.spin ?? null) && !duel?.started
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState('')
  const [confirmingHighStakes, setConfirmingHighStakes] = useState(false)

  const visibleIds = visibleDuelists(duel, spinning)
  const bothKnown = visibleIds.length === 2 && !spinning
  const mustStake = bothKnown && visibleIds[0] === myPlayer.id && !duel?.points
  const mustPick = bothKnown && visibleIds[1] === myPlayer.id && !!duel?.points && !duel.needs_set && !duel.variant && !duel.high_stakes

  const canGoHighStakes =
    !!duel?.points && !duel.started && !duel.high_stakes &&
    visibleIds[0] === myPlayer.id
  const highStakesPoints = duel ? attackerStake({ ...duel, high_stakes: true }) : 0

  async function run(action: () => Promise<void>) {
    setError('')
    setChoosing(true)
    try {
      await action()
    } catch (err) {
      setError((err as { message?: string }).message ?? 'Something went wrong')
    } finally {
      setChoosing(false)
    }
  }

  return (
    <Card className="flex flex-col gap-4 bg-[#0c0f18]/90 text-center">
      <p className="text-xl font-bold text-[#f0c040]" style={{ fontFamily: 'Cinzel, serif' }}>
        {duelTitle(duel)}
      </p>
      <DuelVersus duelistIds={visibleIds} players={players} highStakes={!!duel?.high_stakes} />
      {duel?.spin && !duel.points && !mustStake && (
        <DuelWheel spin={duel.spin} players={players} spinning={spinning} />
      )}
      <p className={(duel?.high_stakes ? visibleIds[0] === myPlayer.id : visibleIds.includes(myPlayer.id)) ? 'font-bold text-[#f0c040]' : 'text-[#9d8a5e]'}>
        {spinning ? 'Who will it be?' : getStatus(duel, visibleIds, myPlayer.id, session.accepting_answers)}
      </p>
      {mustStake && <DuelChoice label={String} disabled={choosing} onChoose={(value) => run(() => onChoose(value))} />}
      {mustPick && <DuelChoice label={duelLetter} disabled={choosing} blocked={blockedDuelVariants(session, duel.set_id)} onChoose={(value) => run(() => onChoose(value))} />}
      {canGoHighStakes && (
        <Button variant="secondary" size="lg" disabled={choosing} onClick={() => setConfirmingHighStakes(true)}>
          🔥 High-stakes (±{highStakesPoints})
        </Button>
      )}
      <ConfirmDialog
        open={confirmingHighStakes && canGoHighStakes}
        title="Go High-stakes?"
        message={`You face the quiz master instead of the defender. Answer right and you win ${highStakesPoints} points, answer wrong and you lose ${highStakesPoints}. There is no going back.`}
        confirmLabel="Go High-stakes"
        cancelLabel="Not now"
        onConfirm={async () => {
          await run(onHighStakes)
          setConfirmingHighStakes(false)
        }}
        onCancel={() => setConfirmingHighStakes(false)}
      />
      {error && <p className="text-sm text-red-400">{error}</p>}
    </Card>
  )
}
