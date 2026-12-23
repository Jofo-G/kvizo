import type { SessionPlayer } from '@/shared/types'

interface Props {
  duelistIds: string[]
  players: SessionPlayer[]
}

/** "A vs B" header; empty places show a question mark */
export function DuelVersus({ duelistIds, players }: Props) {
  return (
    <div className="flex items-start justify-center gap-4">
      <Duelist player={players.find((p) => p.id === duelistIds[0])} />
      <span className="mt-6 text-2xl font-black text-[#f0c040]" style={{ fontFamily: 'Cinzel, serif' }}>
        VS
      </span>
      <Duelist player={players.find((p) => p.id === duelistIds[1])} />
    </div>
  )
}

function Duelist({ player }: { player: SessionPlayer | undefined }) {
  return (
    <div className="flex w-28 min-w-0 flex-col items-center gap-2">
      {player?.avatar_url ? (
        <img
          src={player.avatar_url}
          alt=""
          className="h-20 w-20 rounded-full border-2 border-[#f0c040] object-cover shadow-[0_0_12px_rgba(200,168,75,0.4)]"
        />
      ) : (
        <div
          className={`flex h-20 w-20 items-center justify-center rounded-full border-2 bg-[#10131e] text-3xl font-bold ${
            player ? 'border-[#f0c040] text-[#c8a84b]' : 'border-dashed border-[#7a5c1c] text-[#6b5e42]'
          }`}
        >
          {player ? player.display_name[0]?.toUpperCase() : '?'}
        </div>
      )}
      <span className="w-full truncate text-center font-semibold text-[#e8d5a0]">
        {player?.display_name ?? '—'}
      </span>
    </div>
  )
}
