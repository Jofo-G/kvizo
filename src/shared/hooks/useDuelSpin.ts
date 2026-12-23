import type { DuelSpin } from '@/shared/types'
import { useEffect, useState } from 'react'

export const SPIN_MS = 5000
/** Clients can hear about a spin a few seconds late when they fall back to polling */
const LATE_MS = 4000

function isOver(spin: DuelSpin): boolean {
  return Date.now() - new Date(spin.started_at).getTime() > SPIN_MS + LATE_MS
}

/**
 * Whether the wheel is still spinning on this client. Lets the result
 * stay hidden until the wheel stops. A spin that was already over when the page
 * loaded (e.g. after a refresh) counts as finished and is not replayed.
 */
export function useDuelSpin(spin: DuelSpin | null): boolean {
  const [finished, setFinished] = useState<string | null>(() =>
    spin && isOver(spin) ? spin.started_at : null,
  )
  const spinId = spin?.started_at ?? null

  // A timer rather than the animationend event, which browsers may hold back
  // while the tab is in the background
  useEffect(() => {
    if (!spinId) return
    const timer = setTimeout(() => setFinished(spinId), SPIN_MS)
    return () => clearTimeout(timer)
  }, [spinId])

  return spinId !== null && finished !== spinId
}
