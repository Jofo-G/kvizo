import { Card } from '@/shared/components/Card'
import { DuelVersus } from '@/shared/components/DuelVersus'
import { DuelWheel } from '@/shared/components/DuelWheel'
import { useDuelSpin } from '@/shared/hooks/useDuelSpin'
import { getDuel } from '@/shared/lib/questions'
import type { QuizSession, SessionPlayer } from '@/shared/types'

interface Props {
  session: QuizSession
  players: SessionPlayer[]
  myPlayer: SessionPlayer
}

/** What every player sees during a duel; the duelists' answer form is rendered separately */
export function PlayerDuelView({ session, players, myPlayer }: Props) {
  const duel = getDuel(session)
  const spinning = useDuelSpin(duel?.spin ?? null)

  const started = duel?.points != null
  const hideLast = spinning && !started
  const duelistIds = duel?.duelist_ids ?? []
  const visibleIds = hideLast ? duelistIds.slice(0, -1) : duelistIds
  const isDuelist = visibleIds.includes(myPlayer.id)

  let status: string
  if (started) {
    status = session.accepting_answers
      ? isDuelist ? 'Answer now!' : 'The duel is on…'
      : 'The duel is over'
  } else if (hideLast) {
    status = 'Who will it be?'
  } else if (isDuelist) {
    status = 'You are in the duel — get ready!'
  } else if (visibleIds.length === 2) {
    status = 'The duel is about to start…'
  } else {
    status = visibleIds.length === 0 ? 'Choosing the first duelist…' : 'Choosing the second duelist…'
  }

  return (
    <Card className="flex flex-col gap-4 bg-[#0c0f18]/90 text-center">
      <p className="text-xl font-bold text-[#f0c040]" style={{ fontFamily: 'Cinzel, serif' }}>
        ⚔ Duel{started && ` — ${duel.points} ${duel.points === 1 ? 'point' : 'points'}`}
      </p>
      <DuelVersus duelistIds={visibleIds} players={players} />
      {!started && duel?.spin && (
        <DuelWheel spin={duel.spin} players={players} spinning={spinning} />
      )}
      <p className={isDuelist ? 'font-bold text-[#f0c040]' : 'text-[#9d8a5e]'}>{status}</p>
    </Card>
  )
}
