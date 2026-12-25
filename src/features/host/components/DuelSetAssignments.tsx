import { duelSetLabel } from '@/shared/lib/questions'
import type { DuelSet, SessionPlayer } from '@/shared/types'
import { useState } from 'react'

interface Props {
  sets: DuelSet[]
  players: SessionPlayer[]
  onAssign: (sessionPlayerId: string, setId: string | null) => Promise<void>
}

/** Lets the host decide up front which duel questions each player gets as the defender */
export function DuelSetAssignments({ sets, players, onAssign }: Props) {
  const [saving, setSaving] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  async function assign(playerId: string, setId: string) {
    setError('')
    // Show the new choice right away instead of jumping back until it is saved
    setSaving((prev) => ({ ...prev, [playerId]: setId }))
    try {
      await onAssign(playerId, setId || null)
    } catch {
      setError('Could not save the question set. Please try again.')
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
        The questions each player gets when they are the defender. You can still change it during a duel.
      </p>
      <div className="flex flex-col gap-2">
        {sorted.map((p) => (
          <label key={p.id} className="flex items-center justify-between gap-3 rounded border border-[#7a5c1c] bg-[#0c0f18] px-4 py-3">
            <span className="min-w-0 truncate font-semibold text-[#e8d5a0]">{p.display_name}</span>
            <select
              value={saving[p.id] ?? p.duel_set_id ?? ''}
              disabled={p.id in saving}
              onChange={(e) => void assign(p.id, e.target.value)}
              className="w-1/2 shrink-0 rounded border border-[#7a5c1c] bg-[#080a10] px-2 py-2 text-sm text-[#e8d5a0] outline-none focus:border-[#c8a84b] transition-colors"
            >
              <option value="">Pick later</option>
              {sets.map((set, i) => (
                <option key={set.id} value={set.id}>{duelSetLabel(set.name, i)}</option>
              ))}
            </select>
          </label>
        ))}
        {players.length === 0 && <p className="py-4 text-center text-sm text-[#9d8a5e]">No players yet</p>}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  )
}
