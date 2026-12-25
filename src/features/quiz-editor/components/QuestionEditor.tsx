import { Button } from '@/shared/components/Button'
import { Card } from '@/shared/components/Card'
import { ConfirmDialog } from '@/shared/components/ConfirmDialog'
import { Input } from '@/shared/components/Input'
import { useAutosave } from '@/shared/hooks/useAutosave'
import { DUEL_CHOICES, duelLetter } from '@/shared/lib/questions'
import type { Question, QuestionHint, QuestionOption } from '@/shared/types'
import {
    fetchAcceptedAnswers,
    fetchDuelQuestions,
    fetchHints,
    fetchOptions,
    updateQuestion,
    upsertAcceptedAnswers,
    upsertDuelQuestions,
    upsertHints,
    upsertOptions,
} from '../../quizzes/api/quizApi'
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

function splitLines(raw: string): string[] {
  return raw.split('\n').map((l) => l.trim()).filter(Boolean)
}

/** Everything editable about a question */
interface Draft {
  text: string
  defaultPoints: number
  negativePoints: number
  /** Multiple choice */
  options: Array<Omit<QuestionOption, 'question_id'>>
  /** Open and progressive, one per line */
  acceptedRaw: string
  /** Progressive */
  hints: Array<Omit<QuestionHint, 'question_id'>>
  /** Duel questions A / B / C, with accepted answers as one per line */
  duelQuestions: Array<{ position: number; text: string; answersRaw: string }>
}

/** Loads the parts of a question that live in their own tables */
async function loadDetails(id: string, type: Question['type']): Promise<Partial<Draft>> {
  switch (type) {
    case 'MULTIPLE_CHOICE': {
      const options = await fetchOptions(id)
      return { options: options.map(({ id, position, text, is_correct }) => ({ id, position, text, is_correct })) }
    }
    case 'OPEN': {
      const answers = await fetchAcceptedAnswers(id)
      return { acceptedRaw: answers.map((a) => a.answer).join('\n') }
    }
    case 'PROGRESSIVE_HINTS': {
      const [answers, hints] = await Promise.all([fetchAcceptedAnswers(id), fetchHints(id)])
      return {
        acceptedRaw: answers.map((a) => a.answer).join('\n'),
        hints: hints.map(({ id, position, text, points }) => ({ id, position, text, points })),
      }
    }
    case 'DUEL': {
      const saved = await fetchDuelQuestions(id)
      return {
        duelQuestions: DUEL_CHOICES.map((position) => {
          const item = saved.find((s) => s.position === position)
          return { position, text: item?.text ?? '', answersRaw: item?.accepted_answers.join('\n') ?? '' }
        }),
      }
    }
    default:
      return {}
  }
}

/** Numbers rows 1, 2, 3… so that removing one leaves no gap */
function renumber<T extends { position: number }>(rows: T[]): T[] {
  return rows.map((row, i) => ({ ...row, position: i + 1 }))
}

interface Props {
  question: Question
  quizId: string
  onDelete: () => void
  onMoveUp: () => void
  onMoveDown: () => void
  isFirst: boolean
  isLast: boolean
  /** Lets the page save outstanding edits; returns a cleanup function */
  registerFlush: (questionId: string, flush: () => Promise<boolean>) => () => void
}

export function QuestionEditor({
  question,
  quizId,
  onDelete,
  onMoveUp,
  onMoveDown,
  isFirst,
  isLast,
  registerFlush,
}: Props) {
  const qc = useQueryClient()
  const [collapsed, setCollapsed] = useState(true)
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false)
  const [draft, setDraft] = useState<Draft>(() => ({
    text: question.text ?? '',
    defaultPoints: question.default_points ?? 1,
    negativePoints: question.negative_points ?? 0,
    options: [],
    acceptedRaw: '',
    hints: [],
    duelQuestions: [],
  }))
  const { text, defaultPoints, negativePoints, options, acceptedRaw, hints, duelQuestions } = draft

  // Nothing can be edited until the details are loaded, or a save could overwrite them
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadAttempt, setLoadAttempt] = useState(0)
  // What the database holds, so that a save only touches the tables that changed
  const savedRef = useRef<Partial<Draft>>({})

  const { status, schedule, flush } = useAutosave(save)

  useEffect(() => {
    let stale = false
    loadDetails(question.id, question.type).then(
      (details) => {
        if (stale) return
        savedRef.current = details
        setDraft((d) => ({ ...d, ...details }))
        setLoadState('ready')
      },
      () => {
        if (!stale) setLoadState('error')
      },
    )
    return () => {
      stale = true
    }
  }, [question.id, question.type, loadAttempt])

  useEffect(() => registerFlush(question.id, flush), [registerFlush, question.id, flush])

  function change(changes: Partial<Draft>) {
    const next = { ...draft, ...changes }
    setDraft(next)
    schedule(next)
  }

  async function save(value: Draft) {
    const saved = savedRef.current
    const fields = {
      text: value.text || null,
      default_points: question.type !== 'FOLLOW_UP' && question.type !== 'PAUSE' && question.type !== 'SPECIAL' && question.type !== 'DUEL' ? value.defaultPoints : null,
      negative_points: question.type === 'MULTIPLE_CHOICE' || question.type === 'OPEN' ? value.negativePoints : 0,
    }
    // Update the cache first, so that reopening the page never starts from the old text
    qc.setQueryData<Question[]>(['questions', quizId], (questions) =>
      questions?.map((q) => (q.id === question.id ? { ...q, ...fields } : q)),
    )
    await updateQuestion(question.id, fields)

    if (question.type === 'MULTIPLE_CHOICE' && value.options !== saved.options) {
      await upsertOptions(question.id, value.options)
    }
    if ((question.type === 'OPEN' || question.type === 'PROGRESSIVE_HINTS') && value.acceptedRaw !== saved.acceptedRaw) {
      await upsertAcceptedAnswers(question.id, splitLines(value.acceptedRaw))
    }
    if (question.type === 'PROGRESSIVE_HINTS' && value.hints !== saved.hints) {
      await upsertHints(question.id, value.hints)
    }
    if (question.type === 'DUEL' && value.duelQuestions !== saved.duelQuestions) {
      await upsertDuelQuestions(question.id, value.duelQuestions.map(({ position, text, answersRaw }) => ({
        position,
        text: text.trim(),
        accepted_answers: splitLines(answersRaw),
      })))
    }
    savedRef.current = value
    qc.invalidateQueries({ queryKey: ['questions', quizId] })
  }

  function toggleCollapsed() {
    if (!collapsed) void flush()
    setCollapsed(!collapsed)
  }

  function addOption() {
    change({ options: renumber([...options, { id: crypto.randomUUID(), position: 0, text: '', is_correct: false }]) })
  }

  function addHint() {
    change({ hints: renumber([...hints, { id: crypto.randomUUID(), position: 0, text: '', points: 1 }]) })
  }

  return (
    <Card className="flex flex-col gap-4">
      {/* Header – click to expand/collapse */}
      <div
        className="flex items-center justify-between cursor-pointer"
        onClick={toggleCollapsed}
      >
        <span className={`text-sm font-semibold uppercase tracking-wide ${
          question.type === 'FOLLOW_UP'
            ? 'text-[#f0c040]'
            : question.type === 'PAUSE'
            ? 'text-[#9d8a5e]'
            : question.type === 'SPECIAL'
            ? 'text-[#e07a5f]'
            : question.type === 'DUEL'
            ? 'text-[#4b9de0]'
            : 'text-[#c8a84b]'
        }`}>
          {question.type === 'FOLLOW_UP' ? '↪ FOLLOW-UP' : question.type === 'PAUSE' ? '⏸ PAUSE' : question.type === 'SPECIAL' ? '★ SPECIAL' : question.type === 'DUEL' ? '⚔ DUEL' : question.type.replace('_', ' ')} — Q{question.position}
          {question.text ? ` · ${question.text}` : ''}
        </span>
        <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
          <button disabled={isFirst} onClick={onMoveUp} className="p-1 text-[#9d8a5e] hover:text-[#c8a84b] disabled:opacity-30 transition-colors">
            <ChevronUp className="h-4 w-4" />
          </button>
          <button disabled={isLast} onClick={onMoveDown} className="p-1 text-[#9d8a5e] hover:text-[#c8a84b] disabled:opacity-30 transition-colors">
            <ChevronDown className="h-4 w-4" />
          </button>
          <button
            onClick={() => setShowDeleteConfirmation(true)}
            className="p-1 text-red-600 hover:text-red-400 transition-colors"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={showDeleteConfirmation}
        title="Delete question?"
        message="This question and its answer settings will be deleted."
        confirmLabel="Delete question"
        onConfirm={() => {
          onDelete()
          setShowDeleteConfirmation(false)
        }}
        onCancel={() => setShowDeleteConfirmation(false)}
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
          Could not load this question.{' '}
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
        <div className="flex flex-col gap-5">

          {/* ── Label ──────────────────────────────────────── */}
          <Input
            label="Question label"
            value={text}
            onChange={(e) => change({ text: e.target.value })}
            placeholder="Short text shown in-app (optional)"
          />

          {/* ── Multiple choice ────────────────────────────── */}
          {question.type === 'MULTIPLE_CHOICE' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#9d8a5e]">Options</span>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-2 text-xs text-[#9d8a5e]">
                    Points for correct answer
                    <input
                      type="number"
                      min={1}
                      value={defaultPoints}
                      onChange={(e) => change({ defaultPoints: Number(e.target.value) })}
                      className="w-16 rounded border border-[#7a5c1c] bg-[#080a10] px-2 py-1 text-sm text-[#e8d5a0] outline-none focus:border-[#c8a84b] transition-colors text-center"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[#9d8a5e]">
                    Points lost for wrong answer
                    <input
                      type="number"
                      min={0}
                      value={negativePoints}
                      onChange={(e) => change({ negativePoints: Number(e.target.value) })}
                      className="w-16 rounded border border-[#7a5c1c] bg-[#080a10] px-2 py-1 text-sm text-[#e8d5a0] outline-none focus:border-[#c8a84b] transition-colors text-center"
                    />
                  </label>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                {options.map((opt, i) => (
                  <div key={opt.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={opt.is_correct}
                      onChange={(e) => {
                        const next = [...options]
                        next[i] = { ...next[i], is_correct: e.target.checked }
                        change({ options: next })
                      }}
                      className="h-4 w-4 shrink-0 accent-[#c8a84b]"
                      title="Mark as correct"
                    />
                    <input
                      className="flex-1 rounded border border-[#7a5c1c] bg-[#080a10] px-3 py-1.5 text-sm text-[#e8d5a0] placeholder-[#6b5e42] outline-none focus:border-[#c8a84b] transition-colors"
                      placeholder={`Option ${String.fromCharCode(65 + i)}`}
                      value={opt.text}
                      onChange={(e) => {
                        const next = [...options]
                        next[i] = { ...next[i], text: e.target.value }
                        change({ options: next })
                      }}
                    />
                    <button
                      onClick={() => change({ options: renumber(options.filter((_, j) => j !== i)) })}
                      className="shrink-0 text-red-600 hover:text-red-400 transition-colors"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
              <Button size="sm" variant="secondary" onClick={addOption} className="self-start">
                + Add option
              </Button>
            </div>
          )}

          {/* ── Accepted answers (open + progressive) ──────── */}
          {(question.type === 'OPEN' || question.type === 'PROGRESSIVE_HINTS') && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#9d8a5e]">
                  Accepted answers <span className="normal-case font-normal">(one per line, case-insensitive)</span>
                </span>
                {question.type === 'OPEN' && (
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-2 text-xs text-[#9d8a5e]">
                      Points
                      <input
                        type="number"
                        min={1}
                        value={defaultPoints}
                        onChange={(e) => change({ defaultPoints: Number(e.target.value) })}
                        className="w-16 rounded border border-[#7a5c1c] bg-[#080a10] px-2 py-1 text-sm text-[#e8d5a0] outline-none focus:border-[#c8a84b] transition-colors text-center"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-xs text-[#9d8a5e]">
                      Points lost if wrong
                      <input
                        type="number"
                        min={0}
                        value={negativePoints}
                        onChange={(e) => change({ negativePoints: Number(e.target.value) })}
                        className="w-16 rounded border border-[#7a5c1c] bg-[#080a10] px-2 py-1 text-sm text-[#e8d5a0] outline-none focus:border-[#c8a84b] transition-colors text-center"
                      />
                    </label>
                  </div>
                )}
              </div>
              <textarea
                className="w-full rounded border border-[#7a5c1c] bg-[#080a10] px-4 py-2.5 text-sm text-[#e8d5a0] placeholder-[#6b5e42] outline-none focus:border-[#c8a84b] transition-colors resize-none"
                rows={4}
                value={acceptedRaw}
                onChange={(e) => change({ acceptedRaw: e.target.value })}
                placeholder={"paris\nparis, france\nla belle ville"}
              />
            </div>
          )}

          {/* ── Duel questions A / B / C ───────────────────── */}
          {question.type === 'DUEL' && duelQuestions.map((item, i) => {
            const letter = duelLetter(item.position)
            const update = (changes: Partial<typeof item>) =>
              change({ duelQuestions: duelQuestions.map((d, j) => (j === i ? { ...d, ...changes } : d)) })
            return (
              <div key={item.position} className="flex flex-col gap-2">
                <Input
                  label={`Question ${letter}`}
                  value={item.text}
                  onChange={(e) => update({ text: e.target.value })}
                  placeholder="Only you see this — read it out loud"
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

          {/* ── Progressive hints ──────────────────────────── */}
          {question.type === 'PROGRESSIVE_HINTS' && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#9d8a5e]">Hints</span>
                <label className="flex items-center gap-2 text-xs text-[#9d8a5e]">
                  Points with no hint shown
                  <input
                    type="number"
                    min={1}
                    value={defaultPoints}
                    onChange={(e) => change({ defaultPoints: Number(e.target.value) })}
                    className="w-16 rounded border border-[#7a5c1c] bg-[#080a10] px-2 py-1 text-sm text-[#e8d5a0] outline-none focus:border-[#c8a84b] transition-colors text-center"
                  />
                </label>
              </div>
              <div className="flex flex-col gap-1.5">
                {hints.map((hint, i) => (
                  <div key={hint.id} className="flex items-center gap-2">
                    <span className="shrink-0 w-5 text-center text-xs text-[#6b5e42]">{i + 1}</span>
                    <input
                      className="flex-1 rounded border border-[#7a5c1c] bg-[#080a10] px-3 py-1.5 text-sm text-[#e8d5a0] placeholder-[#6b5e42] outline-none focus:border-[#c8a84b] transition-colors"
                      placeholder={`Hint ${i + 1}`}
                      value={hint.text}
                      onChange={(e) => {
                        const next = [...hints]
                        next[i] = { ...next[i], text: e.target.value }
                        change({ hints: next })
                      }}
                    />
                    <label className="flex items-center gap-1.5 text-xs text-[#6b5e42] shrink-0">
                      pts
                      <input
                        type="number"
                        min={1}
                        value={hint.points}
                        onChange={(e) => {
                          const next = [...hints]
                          next[i] = { ...next[i], points: Number(e.target.value) }
                          change({ hints: next })
                        }}
                        className="w-14 rounded border border-[#7a5c1c] bg-[#080a10] px-2 py-1.5 text-sm text-[#e8d5a0] outline-none focus:border-[#c8a84b] transition-colors text-center"
                      />
                    </label>
                    <button
                      onClick={() => change({ hints: renumber(hints.filter((_, j) => j !== i)) })}
                      className="shrink-0 text-red-600 hover:text-red-400 transition-colors"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
              <Button size="sm" variant="secondary" onClick={addHint} className="self-start">
                + Add hint
              </Button>
            </div>
          )}

          {/* ── Info banners for special types ─────────────── */}
          {question.type === 'FOLLOW_UP' && (
            <p className="text-xs text-[#f0c040]/80 rounded border border-[#c8a84b]/30 bg-[#1a1200] px-3 py-2">
              ↪ Follow-up — no answer needed. During the session the host awards&nbsp;<strong>+1</strong>,&nbsp;<strong>0</strong>, or&nbsp;<strong>−1</strong> to each player manually.
            </p>
          )}
          {question.type === 'PAUSE' && (
            <p className="text-xs text-[#9d8a5e] rounded border border-[#7a5c1c] bg-[#0c0f18] px-3 py-2">
              ⏸ Pause — players see a break screen with no answer input. The label above is shown as the break title. Host clicks Next Question to continue.
            </p>
          )}
          {question.type === 'SPECIAL' && (
            <p className="text-xs text-[#e07a5f]/90 rounded border border-[#e07a5f]/30 bg-[#1a0e0c] px-3 py-2">
              ★ Special — no answer needed. During the session the host gives each player any custom amount of points (positive or negative).
            </p>
          )}

          {question.type === 'DUEL' && (
            <p className="text-xs text-[#4b9de0] rounded border border-[#4b9de0]/30 bg-[#0a121c] px-3 py-2">
              ⚔ Duel — the host picks an attacker and a defender (or spins the wheel). The attacker stakes 1–3 points, the defender picks question A, B or C, and both answer. The attacker can go High-stakes instead: they face your own question instead of the defender, for triple points. The label above stays hidden from players until the duel starts.
            </p>
          )}

          {status !== 'error' && (
            <p role="status" className="text-xs text-[#9d8a5e]">
              {status === 'saving' ? 'Saving…' : status === 'saved' ? '✓ Saved' : 'Changes save automatically'}
            </p>
          )}

        </div>
      )}
    </Card>
  )
}
