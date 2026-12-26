import { duelSetLabel } from '@/shared/lib/questions'
import type { DuelSet, SessionPlayer } from '@/shared/types'
import { useState } from 'react'

const HIGH_STAKES = 'high-stakes'

interface Props {
  sets: DuelSet[]
  players: SessionPlayer[]
  highStakesSetIds: string[]
  onAssign: (sessionPlayerId: string, setIds: string[]) => Promise<void>
  onAssignHighStakes: (setIds: string[]) => Promise<void>
}

/** Lets the host decide which question sets are drawn from: per defender, and for High-stakes */
export function DuelSetAssignments({ sets, players, highStakesSetIds, onAssign, onAssignHighStakes }: Props) {
  // Keyed by session player ID, or HIGH_STAKES
  const [saving, setSaving] = useState<Record<string, string[]>>({})
  const [error, setError] = useState('')

  async function assign(key: string, setIds: string[]) {
    setError('')
    // Show the new choice right away instead of jumping back until it is saved
    setSaving((prev) => ({ ...prev, [key]: setIds }))
    try {
      await (key === HIGH_STAKES ? onAssignHighStakes(setIds) : onAssign(key, setIds))
    } catch {
      setError('Could not save the question sets. Please try again.')
    } finally {
      setSaving((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  function renderRow(key: string, label: string, savedIds: string[], emptyLabel: string) {
    // Leaves out sets that have been deleted since
    const chosen = sets.map((s) => s.id).filter((id) => (saving[key] ?? savedIds).includes(id))
    return (
      <div key={key} role="group" aria-label={label} className="rounded border border-[#7a5c1c] bg-[#0c0f18] px-4 py-3">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate font-semibold text-[#e8d5a0]">{label}</span>
          {chosen.length === 0 && <span className="shrink-0 text-xs text-[#9d8a5e]">{emptyLabel}</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          {sets.map((set, i) => {
            const selected = chosen.includes(set.id)
            return (
              <button
                key={set.id}
                type="button"
                aria-pressed={selected}
                disabled={key in saving}
                onClick={() => void assign(key, selected ? chosen.filter((id) => id !== set.id) : [...chosen, set.id])}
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
  }

  // Players arrive ordered by score, which would make rows jump around
  const sorted = [...players].sort((a, b) => a.display_name.localeCompare(b.display_name))

  return (
    <div>
      <h3 className="mb-1 text-lg font-semibold text-[#c8a84b]" style={{ fontFamily: 'Cinzel, serif' }}>
        ⚔ Duel question sets
      </h3>
      <p className="mb-3 text-xs text-[#9d8a5e]">
        High-stakes draws a random question from its sets, and other duels avoid them. Tap to add or remove a set.
      </p>
      {renderRow(HIGH_STAKES, '🔥 High-stakes', highStakesSetIds, 'Your own questions')}
      {/* A single set needs no assigning to players: every question is drawn from it */}
      {sets.length > 1 && sorted.length > 0 && (
        <>
          <p className="mb-3 mt-4 text-xs text-[#9d8a5e]">
            When a player is the defender, a random question is drawn from their sets.
          </p>
          <div className="flex flex-col gap-2">
            {sorted.map((p) => renderRow(p.id, p.display_name, p.duel_set_ids, 'Any set'))}
          </div>
        </>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  )
}
