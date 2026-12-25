import { Button } from '@/shared/components/Button'
import { Card } from '@/shared/components/Card'
import { ConfirmDialog } from '@/shared/components/ConfirmDialog'
import { Input } from '@/shared/components/Input'
import { LoadingSpinner } from '@/shared/components/LoadingSpinner'
import type { DuelQuestion, Question, QuestionType, QuizExport, QuizExportQuestion } from '@/shared/types'
import {
    createQuestion,
    deleteQuestion,
    exportQuiz,
    fetchDuelSets,
    fetchQuestions,
    replaceQuizFromExport,
    updateQuestion,
} from '../../quizzes/api/quizApi'
import { useQuiz, useUpdateQuiz } from '../../quizzes/hooks/useQuizzes'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, Download, Plus, Upload } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { BulkAddPanel } from './BulkAddPanel'
import { useNavigate, useParams } from 'react-router-dom'
import { DuelSetsEditor } from './DuelSetsEditor'
import { QuestionEditor } from './QuestionEditor'

type JsonRecord = Record<string, unknown>
type Confirmation = {
  message: string
  confirmLabel: string
  onConfirm: () => void | Promise<void>
}

const QUESTION_TYPES: { value: QuestionType; label: string }[] = [
  { value: 'MULTIPLE_CHOICE', label: 'Multiple Choice' },
  { value: 'OPEN', label: 'Open Answer' },
  { value: 'PROGRESSIVE_HINTS', label: 'Progressive Hints' },
  { value: 'FOLLOW_UP', label: '↪ Follow-up' },
  { value: 'SPECIAL', label: '★ Special' },
  { value: 'DUEL', label: '⚔ Duel' },
  { value: 'PAUSE', label: '⏸ Pause' },
]

export function QuizEditorPage() {
  const { quizId } = useParams<{ quizId: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { data: quiz, isLoading: quizLoading } = useQuiz(quizId!)
  const updateQuizMutation = useUpdateQuiz(quizId!)
  const { data: questions, isLoading: questionsLoading } = useQuery({
    queryKey: ['questions', quizId],
    queryFn: () => fetchQuestions(quizId!),
  })

  const { data: duelSets } = useQuery({
    queryKey: ['duel_sets', quizId],
    queryFn: () => fetchDuelSets(quizId!),
  })
  // Changes on import, so that the sets editor starts over from the database
  const [importCount, setImportCount] = useState(0)

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [editingMeta, setEditingMeta] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [transferError, setTransferError] = useState<string | null>(null)
  const [transferring, setTransferring] = useState(false)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)

  // Each question and the duel sets save themselves; these save whatever is still outstanding
  const flushersRef = useRef(new Map<string, () => Promise<boolean>>())
  const registerFlush = useCallback((key: string, flush: () => Promise<boolean>) => {
    const flushers = flushersRef.current
    flushers.set(key, flush)
    return () => {
      flushers.delete(key)
    }
  }, [])

  async function flushQuestions(): Promise<boolean> {
    const results = await Promise.all([...flushersRef.current.values()].map((flush) => flush()))
    return results.every(Boolean)
  }

  async function leave() {
    const target = `/quizzes/${quizId}`
    if (await flushQuestions()) {
      navigate(target)
      return
    }
    setConfirmation({
      message: 'Some changes could not be saved. Leave and lose them?',
      confirmLabel: 'Leave',
      onConfirm: () => navigate(target),
    })
  }

  // Init local state from loaded quiz
  const displayName = quiz?.name ?? ''
  const displayDesc = quiz?.description ?? ''

  async function saveMeta(e: React.FormEvent) {
    e.preventDefault()
    await updateQuizMutation.mutateAsync({ name: name || displayName, description: description || undefined })
    setEditingMeta(false)
  }

  async function handleAddQuestion(type: QuestionType) {
    const pos = (questions?.length ?? 0) + 1
    await createQuestion(quizId!, pos, type)
    qc.invalidateQueries({ queryKey: ['questions', quizId] })
  }

  // Inserts a new question directly at the desired spot instead of appending it at
  // the end and forcing the user to move it up one click at a time.
  async function handleInsertQuestion(type: QuestionType, atIndex: number) {
    const list = questions ?? []
    await Promise.all(list.slice(atIndex).map((q) => updateQuestion(q.id, { position: q.position + 1 })))
    await createQuestion(quizId!, atIndex + 1, type)
    setInsertAt(null)
    qc.invalidateQueries({ queryKey: ['questions', quizId] })
  }

  async function handleDeleteQuestion(q: Question) {
    await deleteQuestion(q.id)
    // Re-number positions
    const remaining = (questions ?? []).filter((x) => x.id !== q.id)
    await Promise.all(
      remaining.map((x, i) =>
        x.position !== i + 1 ? updateQuestion(x.id, { position: i + 1 }) : Promise.resolve(),
      ),
    )
    qc.invalidateQueries({ queryKey: ['questions', quizId] })
  }

  async function swapPositions(a: Question, b: Question) {
    await Promise.all([
      updateQuestion(a.id, { position: b.position }),
      updateQuestion(b.id, { position: a.position }),
    ])
    qc.invalidateQueries({ queryKey: ['questions', quizId] })
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  async function handleBulkDelete() {
    if (!selectedIds.size) return
    setConfirmation({
      message: `Delete ${selectedIds.size} question(s)?`,
      confirmLabel: 'Delete questions',
      onConfirm: deleteSelectedQuestions,
    })
  }

  async function deleteSelectedQuestions() {
    await Promise.all([...selectedIds].map((id) => deleteQuestion(id)))
    const remaining = (questions ?? []).filter((q) => !selectedIds.has(q.id))
    await Promise.all(
      remaining.map((q, i) =>
        q.position !== i + 1 ? updateQuestion(q.id, { position: i + 1 }) : Promise.resolve(),
      ),
    )
    setSelectedIds(new Set())
    setSelectMode(false)
    qc.invalidateQueries({ queryKey: ['questions', quizId] })
  }

  function downloadExport() {
    if (!quiz) return
    setTransferError(null)
    setTransferring(true)
    flushQuestions()
      .then((saved) => {
        if (!saved) throw new Error('Unsaved changes')
        return fetchQuestions(quizId!)
      })
      .then((latest) => exportQuiz(quiz, latest))
      .then((data) => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
        const link = document.createElement('a')
        link.href = url
        link.download = `${quiz.name.trim().replace(/[^a-z0-9]+/gi, '-').replace(/(^-|-$)/g, '') || 'quiz'}.json`
        link.click()
        URL.revokeObjectURL(url)
      })
      .catch(() => setTransferError('Could not export this quiz. Please try again.'))
      .finally(() => setTransferring(false))
  }

  async function handleImport(file: File) {
    try {
      setTransferError(null)
      const importedQuiz = parseQuizExport(JSON.parse(await file.text()))
      setConfirmation({
        message: `Replace this quiz with "${importedQuiz.quiz.name}" and its ${importedQuiz.questions.length} question(s)? This cannot be undone.`,
        confirmLabel: 'Replace quiz',
        onConfirm: async () => {
          setTransferring(true)
          try {
            // A set saved after the import would come back next to the imported ones
            if (!(await flushQuestions())) throw new Error('Some changes could not be saved. Please try again.')
            await replaceQuizFromExport(quizId!, importedQuiz)
            setImportCount((n) => n + 1)
            await qc.invalidateQueries({ queryKey: ['duel_sets', quizId] })
            await qc.invalidateQueries({ queryKey: ['quiz', quizId] })
            await qc.invalidateQueries({ queryKey: ['questions', quizId] })
            setConfirmation(null)
          } catch (error) {
            setTransferError(error instanceof Error ? error.message : 'Could not import that file.')
          } finally {
            setTransferring(false)
          }
        },
      })
    } catch (error) {
      setTransferError(error instanceof Error ? error.message : 'Could not import that file.')
    } finally {
      setTransferring(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  if (quizLoading || questionsLoading) return <LoadingSpinner />

  return (
    <div className="relative min-h-screen" style={{ backgroundImage: 'url(/bg.jpg)', backgroundSize: 'cover', backgroundPosition: 'center' }}>
      <div className="absolute inset-0 bg-[#080a10]/80" />
      <div className="relative z-10 min-h-screen">
      {/* Header */}
      <header className="border-b border-[#7a5c1c] bg-[#0c0f18]/90 backdrop-blur-sm shadow-[0_2px_15px_rgba(200,168,75,0.1)]">
        <div className="mx-auto flex max-w-4xl items-center gap-4 px-4 py-4">
          <button
            onClick={() => void leave()}
            className="text-[#9d8a5e] hover:text-[#c8a84b] transition-colors"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <h1 className="text-xl font-bold text-[#c8a84b]" style={{ fontFamily: 'Cinzel, serif' }}>
            {editingMeta ? 'Edit Quiz Info' : displayName}
          </h1>
          {!editingMeta && (
            <div className="ml-auto flex items-center gap-1">
              <button type="button" title="Export quiz JSON" aria-label="Export quiz JSON" onClick={downloadExport} disabled={transferring} className="p-2 text-[#9d8a5e] hover:text-[#c8a84b] disabled:opacity-40 transition-colors">
                <Download className="h-4 w-4" />
              </button>
              <button type="button" title="Import quiz JSON" aria-label="Import quiz JSON" onClick={() => importInputRef.current?.click()} disabled={transferring} className="p-2 text-[#9d8a5e] hover:text-[#c8a84b] disabled:opacity-40 transition-colors">
                <Upload className="h-4 w-4" />
              </button>
              <input ref={importInputRef} type="file" accept="application/json,.json" className="hidden" onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void handleImport(file)
              }} />
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setName(displayName)
                  setDescription(displayDesc)
                  setEditingMeta(true)
                }}
              >
                Edit info
              </Button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 flex flex-col gap-6">
        {transferError && <p role="alert" className="rounded border border-red-500/50 bg-red-950/40 px-3 py-2 text-sm text-red-200">{transferError}</p>}
        {/* Meta edit */}
        {editingMeta && (
          <Card>
            <form onSubmit={saveMeta} className="flex flex-col gap-4">
              <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
              <Input
                label="Description (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <div className="flex gap-2">
                <Button type="submit" disabled={updateQuizMutation.isPending}>
                  {updateQuizMutation.isPending ? 'Saving…' : 'Save'}
                </Button>
                <Button variant="ghost" type="button" onClick={() => setEditingMeta(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          </Card>
        )}

        {/* Duel question sets, once the quiz has any use for them */}
        {(questions?.some((q) => q.type === 'DUEL') || !!duelSets?.length) && (
          <DuelSetsEditor key={importCount} quizId={quizId!} registerFlush={registerFlush} />
        )}

        {/* Questions */}
        <div className="flex flex-col gap-4">
          {/* Bulk-delete toolbar */}
          {(questions?.length ?? 0) > 0 && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => { setSelectMode((s) => !s); setSelectedIds(new Set()) }}
                className="text-sm font-medium text-[#9d8a5e] hover:text-[#c8a84b] underline underline-offset-2 transition-colors"
              >
                {selectMode ? 'Cancel' : 'Bulk delete'}
              </button>
              {selectMode && (
                <>
                  <label className="flex items-center gap-1.5 text-sm text-[#9d8a5e] cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#c8a84b]"
                      checked={selectedIds.size === questions!.length}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? new Set(questions!.map((q) => q.id)) : new Set())
                      }
                    />
                    Select all
                  </label>
                  <button
                    type="button"
                    disabled={selectedIds.size === 0}
                    onClick={handleBulkDelete}
                    className="ml-auto rounded bg-gradient-to-b from-[#c0392b] to-[#7f1d1d] px-3 py-1.5 text-sm font-semibold text-white border border-[#ef4444] hover:from-[#e74c3c] hover:to-[#991b1b] disabled:opacity-40 transition-all"
                  >
                    Delete {selectedIds.size > 0 ? `${selectedIds.size} ` : ''}selected
                  </button>
                </>
              )}
            </div>
          )}

          <InsertDivider
            isOpen={insertAt === 0}
            onToggle={() => setInsertAt((cur) => (cur === 0 ? null : 0))}
            onInsert={(type) => handleInsertQuestion(type, 0)}
          />

          {questions?.map((q, i) => (
            <div key={q.id} className="contents">
              <div className="flex items-start gap-2">
                {selectMode && (
                  <input
                    type="checkbox"
                    checked={selectedIds.has(q.id)}
                    onChange={() => toggleSelect(q.id)}
                    className="mt-4 h-4 w-4 shrink-0 accent-[#c8a84b]"
                  />
                )}
                <div className="flex-1 min-w-0">
                  <QuestionEditor
                    question={q}
                    quizId={quizId!}
                    onDelete={() => handleDeleteQuestion(q)}
                    onMoveUp={() => swapPositions(q, questions[i - 1])}
                    onMoveDown={() => swapPositions(q, questions[i + 1])}
                    isFirst={i === 0}
                    registerFlush={registerFlush}
                    isLast={i === (questions?.length ?? 1) - 1}
                  />
                </div>
              </div>
              <InsertDivider
                isOpen={insertAt === i + 1}
                onToggle={() => setInsertAt((cur) => (cur === i + 1 ? null : i + 1))}
                onInsert={(type) => handleInsertQuestion(type, i + 1)}
              />
            </div>
          ))}
        </div>

        {/* Add question */}
        <BulkAddPanel quizId={quizId!} nextPosition={(questions?.length ?? 0) + 1} />

        <Card>
          <p className="mb-3 text-sm font-medium text-[#9d8a5e] uppercase tracking-wider">
            Add a single question
          </p>
          <div className="flex flex-wrap gap-2">
            {QUESTION_TYPES.map((t) => (
              <Button
                key={t.value}
                variant="secondary"
                size="sm"
                onClick={() => handleAddQuestion(t.value)}
              >
                + {t.label}
              </Button>
            ))}
          </div>
        </Card>
      </main>
      </div>
      <ConfirmDialog
        open={!!confirmation}
        title="Are you sure?"
        message={confirmation?.message ?? ''}
        confirmLabel={confirmation?.confirmLabel}
        onConfirm={async () => {
          if (!confirmation) return
          await confirmation.onConfirm()
          if (confirmation.confirmLabel === 'Delete questions') setConfirmation(null)
        }}
        onCancel={() => setConfirmation(null)}
      />
    </div>
  )
}

interface InsertDividerProps {
  isOpen: boolean
  onToggle: () => void
  onInsert: (type: QuestionType) => void
}

// Hover/tap control between questions so a new one can be dropped exactly where it's
// needed, instead of always landing at the bottom and needing repeated "move up" clicks.
function InsertDivider({ isOpen, onToggle, onInsert }: InsertDividerProps) {
  return (
    <div className="relative flex items-center gap-2 py-1">
      <div className="h-px flex-1 bg-[#2a2f3d]" />
      <button
        type="button"
        onClick={onToggle}
        title="Insert question here"
        aria-label="Insert question here"
        className={`z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all ${
          isOpen
            ? 'border-[#c8a84b] bg-[#c8a84b] text-[#1a0e00]'
            : 'border-[#7a5c1c] bg-[#10131e] text-[#9d8a5e] hover:border-[#c8a84b] hover:text-[#c8a84b]'
        }`}
      >
        <Plus className="h-3 w-3" />
      </button>
      <div className="h-px flex-1 bg-[#2a2f3d]" />

      {isOpen && (
        <div className="absolute left-1/2 top-full z-20 mt-1 flex w-max max-w-[92vw] -translate-x-1/2 flex-wrap justify-center gap-1.5 rounded border border-[#7a5c1c] bg-[#10131e] p-2 shadow-lg">
          {QUESTION_TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => onInsert(t.value)}
              className="rounded border border-[#7a5c1c] bg-[#1a1f2e] px-2 py-1 text-xs font-semibold text-[#9d8a5e] transition-colors hover:border-[#c8a84b] hover:text-[#c8a84b]"
            >
              + {t.label}
            </button>
          ))}
          <button
            type="button"
            onClick={onToggle}
            className="rounded px-2 py-1 text-xs text-[#9d8a5e] hover:text-[#c8a84b]"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}

function parseQuizExport(value: unknown): QuizExport {
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.quiz) || !Array.isArray(value.questions)) {
    throw new Error('This is not a supported Kvizo quiz export.')
  }
  if (typeof value.quiz.name !== 'string' || !value.quiz.name.trim() || (value.quiz.description !== null && typeof value.quiz.description !== 'string')) {
    throw new Error('The quiz name or description is invalid.')
  }

  return {
    version: 1 as const,
    quiz: { name: value.quiz.name.trim(), description: value.quiz.description },
    questions: value.questions.map((question, index) => parseQuestion(question, index)),
    duel_sets: value.duel_sets === undefined ? parseOldDuelSets(value.questions) : parseDuelSets(value.duel_sets),
  }
}

function parseDuelSets(value: unknown): QuizExport['duel_sets'] {
  if (!Array.isArray(value)) throw new Error('The duel question sets are invalid.')
  return value.map((set, index) => {
    if (!isRecord(set) || typeof set.name !== 'string' || !Array.isArray(set.questions) || !set.questions.every(isDuelQuestion)) {
      throw new Error(`Duel question set ${index + 1} is invalid.`)
    }
    return { name: set.name, questions: set.questions }
  })
}

/** Older exports keep A / B / C on each duel question; each duel that has any becomes a set */
function parseOldDuelSets(questions: unknown[]): QuizExport['duel_sets'] {
  return questions.flatMap((question, index) => {
    if (!isRecord(question) || question.duel_questions === undefined) return []
    const items = question.duel_questions
    if (!Array.isArray(items) || !items.every(isDuelQuestion)) {
      throw new Error(`Question ${index + 1} has an invalid duel question.`)
    }
    if (!items.some((item) => item.text.trim() || item.accepted_answers.length > 0)) return []
    const label = typeof question.text === 'string' ? question.text.trim() : ''
    return [{ name: label || `Duel Q${index + 1}`, questions: items }]
  })
}

function isDuelQuestion(value: unknown): value is DuelQuestion {
  return isRecord(value) && isPositiveInteger(value.position) && value.position <= 3 && typeof value.text === 'string' &&
    Array.isArray(value.accepted_answers) && value.accepted_answers.every((answer) => typeof answer === 'string')
}

function parseQuestion(value: unknown, index: number): QuizExportQuestion {
  if (!isRecord(value) || !['MULTIPLE_CHOICE', 'OPEN', 'PROGRESSIVE_HINTS', 'FOLLOW_UP', 'PAUSE', 'SPECIAL', 'DUEL'].includes(String(value.type))) {
    throw new Error(`Question ${index + 1} has an invalid type.`)
  }
  if ((value.text !== null && typeof value.text !== 'string') || (value.default_points !== null && !isPositiveInteger(value.default_points))) {
    throw new Error(`Question ${index + 1} has invalid text or points.`)
  }
  const negativePoints = value.negative_points === undefined ? 0 : value.negative_points
  if (!isNonNegativeInteger(negativePoints)) {
    throw new Error(`Question ${index + 1} has invalid negative points.`)
  }
  const options = parseItems<QuizExportQuestion['options'][number]>(value.options, index, 'option', (option) =>
    isRecord(option) && isPositiveInteger(option.position) && typeof option.text === 'string' && typeof option.is_correct === 'boolean',
  )
  const acceptedAnswers = parseItems<string>(value.accepted_answers, index, 'accepted answer', (answer) => typeof answer === 'string')
  const hints = parseItems<QuizExportQuestion['hints'][number]>(value.hints, index, 'hint', (hint) =>
    isRecord(hint) && isPositiveInteger(hint.position) && typeof hint.text === 'string' && isPositiveInteger(hint.points),
  )
  return { type: value.type as QuestionType, text: value.text, default_points: value.default_points, negative_points: negativePoints, options, accepted_answers: acceptedAnswers, hints }
}

function parseItems<T>(value: unknown, questionIndex: number, label: string, isValid: (item: unknown) => boolean): T[] {
  if (!Array.isArray(value) || !value.every(isValid)) {
    throw new Error(`Question ${questionIndex + 1} has an invalid ${label}.`)
  }
  return value as T[]
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}
