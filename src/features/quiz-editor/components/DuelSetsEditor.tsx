import { Button } from '@/shared/components/Button'
import { Card } from '@/shared/components/Card'
import { ConfirmDialog } from '@/shared/components/ConfirmDialog'
import { Input } from '@/shared/components/Input'
import { useAutosave } from '@/shared/hooks/useAutosave'
import { DUEL_CHOICES, duelLetter, duelSetLabel } from '@/shared/lib/questions'
import type { DuelSet } from '@/shared/types'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { fetchDuelSets, saveDuelSets } from '../../quizzes/api/quizApi'

interface SetDraft {
  id: string
  name: string
  /** A / B / C, with accepted answers as one per line */
  questions: Array<{ position: number; text: string; answersRaw: string }>
}

function toDraft(set: DuelSet): SetDraft {
  return {
    id: set.id,
    name: set.name,
    questions: DUEL_CHOICES.map((position) => {
      const item = set.questions.find((q) => q.position === position)
      return { position, text: item?.text ?? '', answersRaw: item?.accepted_answers.join('\n') ?? '' }
    }),
  }
}

function fromDraft({ id, name, questions }: SetDraft): DuelSet {
  return {
    id,
    name: name.trim(),
    questions: questions.map(({ position, text, answersRaw }) => ({
      position,
      text: text.trim(),
      accepted_answers: answersRaw.split('\n').map((l) => l.trim()).filter(Boolean),
    })),
  }
}

interface Props {
  quizId: string
  /** Lets the page save outstanding edits; returns a cleanup function */
  registerFlush: (key: string, flush: () => Promise<boolean>) => () => void
}

/** The quiz's duel question sets, shared by all of its duels */
export function DuelSetsEditor({ quizId, registerFlush }: Props) {
  const qc = useQueryClient()
  const [collapsed, setCollapsed] = useState(true)
  const [openId, setOpenId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [sets, setSets] = useState<SetDraft[]>([])

  // Nothing can be edited until the sets are loaded, or a save could overwrite them
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadAttempt, setLoadAttempt] = useState(0)
  // IDs in the database, to know which sets a save has to delete
  const savedIdsRef = useRef<string[]>([])

  const { status, schedule, flush } = useAutosave(save)

  useEffect(() => {
    let stale = false
    fetchDuelSets(quizId).then(
      (loaded) => {
        if (stale) return
        savedIdsRef.current = loaded.map((s) => s.id)
        setSets(loaded.map(toDraft))
        setLoadState('ready')
      },
      () => {
        if (!stale) setLoadState('error')
      },
    )
    return () => {
      stale = true
    }
  }, [quizId, loadAttempt])

  useEffect(() => registerFlush('duel-sets', flush), [registerFlush, flush])

  function change(next: SetDraft[]) {
    setSets(next)
    schedule(next)
  }

  async function save(value: SetDraft[]) {
    const ids = value.map((s) => s.id)
    await saveDuelSets(quizId, value.map(fromDraft), savedIdsRef.current.filter((id) => !ids.includes(id)))
    savedIdsRef.current = ids
    void qc.invalidateQueries({ queryKey: ['duel_sets', quizId] })
  }

  function addSet() {
    const id = crypto.randomUUID()
    change([...sets, toDraft({ id, name: '', questions: [] })])
    setOpenId(id)
  }

  function updateSet(id: string, changes: Partial<SetDraft>) {
    change(sets.map((s) => (s.id === id ? { ...s, ...changes } : s)))
  }

  return (
    <Card className="flex flex-col gap-4">
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={() => {
          if (!collapsed) void flush()
          setCollapsed(!collapsed)
        }}
        className="flex items-center justify-between text-left text-sm font-semibold uppercase tracking-wide text-[#4b9de0]"
      >
        <span>⚔ Duel question sets{loadState === 'ready' ? ` (${sets.length})` : ''}</span>
        {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
      </button>

      <ConfirmDialog
        open={deletingId !== null}
        title="Delete question set?"
        message="Questions A, B and C of this set will be deleted."
        confirmLabel="Delete set"
        onConfirm={() => {
          change(sets.filter((s) => s.id !== deletingId))
          setDeletingId(null)
        }}
        onCancel={() => setDeletingId(null)}
      />

      {status === 'error' && (
        <p role="alert" className="rounded border border-red-500/50 bg-red-950/40 px-3 py-2 text-sm text-red-200">
          Your changes are not saved yet. Retrying…{' '}
          <button type="button" onClick={() => void flush()} className="underline underline-offset-2 hover:text-white">
            Try now
          </button>
        </p>
      )}

      {!collapsed && loadState === 'loading' && <p className="text-sm text-[#9d8a5e]">Loading…</p>}

      {!collapsed && loadState === 'error' && (
        <p role="alert" className="text-sm text-red-200">
          Could not load the question sets.{' '}
          <button
            type="button"
            onClick={() => {
              setLoadState('loading')
              setLoadAttempt((n) => n + 1)
            }}
            className="underline underline-offset-2 hover:text-white"
          >
            Try again
          </button>
        </p>
      )}

      {!collapsed && loadState === 'ready' && (
        <>
          <p className="text-sm text-[#9d8a5e]">
            Every duel in this quiz draws a random question from these sets. In the lobby you can choose which sets each player gets and which are for High-stakes.
          </p>

          {sets.map((set, i) => {
            const label = duelSetLabel(set.name, i)
            const open = openId === set.id
            return (
              <div key={set.id} className="rounded border border-[#7a5c1c]">
                <div className="flex items-center">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenId(open ? null : set.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 px-3 py-3 text-left font-semibold text-[#e8d5a0] hover:text-[#c8a84b] transition-colors"
                  >
                    {open ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
                    <span className="truncate">{label}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${label}`}
                    onClick={() => setDeletingId(set.id)}
                    className="shrink-0 p-3 text-red-600 hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                {open && (
                  <div className="flex flex-col gap-5 border-t border-[#7a5c1c] p-3 sm:p-4">
                    <Input
                      label="Set name"
                      value={set.name}
                      onChange={(e) => updateSet(set.id, { name: e.target.value })}
                      placeholder="A topic, shown to players above the question"
                    />
                    {set.questions.map((item) => {
                      const letter = duelLetter(item.position)
                      const update = (changes: Partial<typeof item>) =>
                        updateSet(set.id, {
                          questions: set.questions.map((q) => (q.position === item.position ? { ...q, ...changes } : q)),
                        })
                      return (
                        <div key={item.position} className="flex flex-col gap-2">
                          <Input
                            label={`Question ${letter}`}
                            value={item.text}
                            onChange={(e) => update({ text: e.target.value })}
                            placeholder="Players see this once you open answers"
                          />
                          <textarea
                            aria-label={`Accepted answers for question ${letter}`}
                            className="w-full rounded border border-[#7a5c1c] bg-[#080a10] px-4 py-2.5 text-sm text-[#e8d5a0] placeholder-[#6b5e42] outline-none focus:border-[#c8a84b] transition-colors resize-none"
                            rows={2}
                            value={item.answersRaw}
                            onChange={(e) => update({ answersRaw: e.target.value })}
                            placeholder="Accepted answers, one per line"
                          />
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}

          <Button size="sm" variant="secondary" onClick={addSet} className="self-start">
            + Add question set
          </Button>

          {status !== 'error' && (
            <p role="status" className="text-xs text-[#9d8a5e]">
              {status === 'saving' ? 'Saving…' : status === 'saved' ? '✓ Saved' : 'Changes save automatically'}
            </p>
          )}
        </>
      )}
    </Card>
  )
}
