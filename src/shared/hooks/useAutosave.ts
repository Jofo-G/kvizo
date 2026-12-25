import { useCallback, useEffect, useRef, useState } from 'react'

const SAVE_DELAY = 800
const RETRY_DELAY = 5000

export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error'

/**
 * Saves a value shortly after its last change. Saves never overlap, and a failed one is
 * retried. `flush` saves anything outstanding now and resolves to whether it succeeded.
 */
export function useAutosave<T>(save: (value: T) => Promise<void>) {
  const [status, setStatus] = useState<AutosaveStatus>('idle')
  const saveRef = useRef(save)
  const pendingRef = useRef<{ value: T } | null>(null)
  const runningRef = useRef<Promise<boolean> | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mountedRef = useRef(false)

  useEffect(() => {
    saveRef.current = save
  })

  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timerRef.current)
    if (runningRef.current) return runningRef.current
    if (!pendingRef.current) return Promise.resolve(true)

    async function run() {
      // Loops because the user may keep editing while a save is in flight
      while (pendingRef.current) {
        const current = pendingRef.current
        pendingRef.current = null
        setStatus('saving')
        try {
          await saveRef.current(current.value)
        } catch (error) {
          console.error('Autosave failed', error)
          pendingRef.current ??= current
          setStatus('error')
          clearTimeout(timerRef.current)
          if (mountedRef.current) timerRef.current = setTimeout(() => void flushRef.current(), RETRY_DELAY)
          return false
        }
      }
      setStatus('saved')
      return true
    }

    const running = run().finally(() => {
      runningRef.current = null
    })
    runningRef.current = running
    return running
  }, [])
  const flushRef = useRef(flush)

  const schedule = useCallback((value: T) => {
    pendingRef.current = { value }
    setStatus('saving')
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => void flush(), SAVE_DELAY)
  }, [flush])

  useEffect(() => {
    mountedRef.current = true

    // Phones may never fire beforeunload, so also save when the page is hidden
    function handleVisibilityChange() {
      if (document.visibilityState === 'hidden') void flush()
    }
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      if (!pendingRef.current && !runningRef.current) return
      event.preventDefault()
      void flush()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('beforeunload', handleBeforeUnload)
      mountedRef.current = false
      void flush()
    }
  }, [flush])

  return { status, schedule, flush }
}
