import { Button } from '@/shared/components/Button'
import { Card } from '@/shared/components/Card'
import { ConfirmDialog } from '@/shared/components/ConfirmDialog'
import { DuelChoice } from '@/shared/components/DuelChoice'
import { DuelVersus } from '@/shared/components/DuelVersus'
import { DuelWheel } from '@/shared/components/DuelWheel'
import { useDuelSpin } from '@/shared/hooks/useDuelSpin'
import { duelLetter, getDuel, visibleDuelists } from '@/shared/lib/questions'
import type { DuelState, QuizSession, SessionPlayer } from '@/shared/types'
import { useState } from 'react'

interface Props {
  session: QuizSession
  players: SessionPlayer[]
  myPlayer: SessionPlayer
  onChoose: (value: number) => Promise<void>
  onJoker: () => Promise<void>
}

function getStatus(duel: DuelState | null, visibleIds: string[], myId: string, accepting: boolean): string {
  const [attacker, defender] = visibleIds
  if (!attacker) return 'Choosing the attacker…'
  if (!defender) return attacker === myId ? 'You are the attacker! Choosing the defender…' : 'Choosing the defender…'
  if (!duel?.points) return attacker === myId ? 'How many points do you stake?' : 'The attacker is choosing the points…'
  if (!duel.variant) return defender === myId ? 'Pick a question' : 'The defender is picking a question…'
  if (!duel.started) return `Question ${duelLetter(duel.variant)} — listen to the host`
  if (!accepting) return 'The duel is over'
  return visibleIds.includes(myId) ? 'Answer now!' : 'The duel is on…'
}

/** What every player sees during a duel; the duelists' answer form is rendered separately */
export function PlayerDuelView({ session, players, myPlayer, onChoose, onJoker }: Props) {
  const duel = getDuel(session)
  const spinning = useDuelSpin(duel?.spin ?? null) && !duel?.started
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState('')
  const [confirmingJoker, setConfirmingJoker] = useState(false)

  const visibleIds = visibleDuelists(duel, spinning)
  const bothKnown = visibleIds.length === 2 && !spinning
  const mustStake = bothKnown && visibleIds[0] === myPlayer.id && !duel?.points
  const mustPick = bothKnown && visibleIds[1] === myPlayer.id && !!duel?.points && !duel.variant

  const canUseJoker =
    !!duel?.variant && !duel.started && duel.used_variants.length < 2 &&
    visibleIds.includes(myPlayer.id) && !myPlayer.joker_used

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
        ⚔ Duel{duel?.points && ` — ${duel.points} ${duel.points === 1 ? 'point' : 'points'}`}
      </p>
      <DuelVersus duelistIds={visibleIds} players={players} />
      {duel?.spin && !duel.points && !mustStake && (
        <DuelWheel spin={duel.spin} players={players} spinning={spinning} />
      )}
      <p className={visibleIds.includes(myPlayer.id) ? 'font-bold text-[#f0c040]' : 'text-[#9d8a5e]'}>
        {spinning ? 'Who will it be?' : getStatus(duel, visibleIds, myPlayer.id, session.accepting_answers)}
      </p>
      {mustStake && <DuelChoice label={String} disabled={choosing} onChoose={(value) => run(() => onChoose(value))} />}
      {mustPick && <DuelChoice label={duelLetter} disabled={choosing} onChoose={(value) => run(() => onChoose(value))} />}
      {!!duel?.used_variants.length && (
        <p className="font-bold text-[#9f69e0]">🃏 Joker played — new question!</p>
      )}
      {canUseJoker && (
        <Button variant="secondary" size="lg" disabled={choosing} onClick={() => setConfirmingJoker(true)}>
          🃏 Use Joker
        </Button>
      )}
      <ConfirmDialog
        open={confirmingJoker && canUseJoker}
        title="Use your Joker?"
        message="You get a new question instead of this one. You only have one Joker for the whole quiz."
        confirmLabel="Use Joker"
        cancelLabel="Keep it"
        onConfirm={async () => {
          await run(onJoker)
          setConfirmingJoker(false)
        }}
        onCancel={() => setConfirmingJoker(false)}
      />
      {error && <p className="text-sm text-red-400">{error}</p>}
    </Card>
  )
}
