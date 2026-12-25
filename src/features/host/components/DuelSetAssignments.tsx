import { duelSetLabel } from '@/shared/lib/questions'
import type { DuelSet, SessionPlayer } from '@/shared/types'
import { useState } from 'react'

interface Props {
  sets: DuelSet[]
  players: SessionPlayer[]
  onAssign: (sessionPlayerId: string, setIds: string[]) => Promise<void>
}

/** Lets the host decide which question sets are drawn from when a player is the defender */
export function DuelSetAssignments({ sets, players, onAssign }: Props) {
  const [saving, setSaving] = useState<Record<string, string[]>>({})
  const [error, setError] = useState('')

  async function assign(playerId: string, setIds: string[]) {
    setError('')
    // Show the new choice right away instead of jumping back until it is saved
    setSaving((prev) => ({ ...prev, [playerId]: setIds }))
    try {
      await onAssign(playerId, setIds)
    } catch {
      setError('Could not save the question sets. Please try again.')
    } finally {
      setSaving((prev) => {
        const next = { ...prev }
        delete next[playerId]
        return next
      })
    }
  }

  // Players arrive ordered by score, which would make rows jump around
  const sorted = [...players].sort((a, b) => a.display_name.localeCompare(b.display_name))

  return (
    <div>
      <h3 className="mb-1 text-lg font-semibold text-[#c8a84b]" style={{ fontFamily: 'Cinzel, serif' }}>
        ⚔ Duel question sets
      </h3>
      <p className="mb-3 text-xs text-[#9d8a5e]">
        When a player is the defender, a random question is drawn from their sets. Tap to add or remove a set.
      </p>
      <div className="flex flex-col gap-2">
        {sorted.map((p) => {
          // Leaves out sets that have been deleted since
          const chosen = sets.map((s) => s.id).filter((id) => (saving[p.id] ?? p.duel_set_ids).includes(id))
          return (
            <div key={p.id} role="group" aria-label={p.display_name} className="rounded border border-[#7a5c1c] bg-[#0c0f18] px-4 py-3">
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-semibold text-[#e8d5a0]">{p.display_name}</span>
                {chosen.length === 0 && <span className="shrink-0 text-xs text-[#9d8a5e]">Any set</span>}
              </div>
              <div className="flex flex-wrap gap-2">
                {sets.map((set, i) => {
                  const selected = chosen.includes(set.id)
                  return (
                    <button
                      key={set.id}
                      type="button"
                      aria-pressed={selected}
                      disabled={p.id in saving}
                      onClick={() => void assign(p.id, selected ? chosen.filter((id) => id !== set.id) : [...chosen, set.id])}
                      className={`max-w-full truncate rounded border px-3 py-2 text-sm font-semibold transition-colors ${
                        selected
                          ? 'border-[#f0c040] bg-[#2a1f08] text-[#f0c040]'
                          : 'border-[#7a5c1c] bg-[#10131e] text-[#9d8a5e] hover:border-[#c8a84b] hover:text-[#c8a84b]'
                      }`}
                    >
                      {duelSetLabel(set.name, i)}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
        {players.length === 0 && <p className="py-4 text-center text-sm text-[#9d8a5e]">No players yet</p>}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  )
}
