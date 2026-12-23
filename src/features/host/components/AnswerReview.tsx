import { Card } from '@/shared/components/Card'
import { formatSigned } from '@/shared/lib/questions'
import type { Answer, Question, QuestionOption, SessionPlayer } from '@/shared/types'
import { Check, X } from 'lucide-react'

interface Props {
  question: Question
  answers: Answer[]
  players: SessionPlayer[]
  options: QuestionOption[]
  /** Answers are still open: show them as they come in, without revealing the result */
  live: boolean
  /** Results the host just set that the server has not confirmed yet */
  overrides: Record<string, boolean>
  loading: Record<string, 'approve' | 'reject' | null>
  onOverride: (answer: Answer, correct: boolean) => void
}

const iconButton =
  'flex h-11 w-11 items-center justify-center rounded border transition-colors disabled:opacity-60'
const inactiveButton = 'border-[#7a5c1c]/60 text-[#6b5e42]'

export function AnswerReview({ question, answers, players, options, live, overrides, loading, onOverride }: Props) {
  const rows = answers
    // A duelist who never answered gets an empty row when the duel closes
    .filter((a) => !live || a.answer_text !== null || a.selected_option_id !== null)
    .sort((a, b) => new Date(a.submitted_at).getTime() - new Date(b.submitted_at).getTime())
    .map((answer) => ({ answer, correct: overrides[answer.id] ?? answer.is_correct }))
  const correctCount = rows.filter((r) => r.correct === true).length
  const wrongCount = rows.filter((r) => r.correct === false).length

  if (rows.length === 0) return null

  function answerLabel(answer: Answer) {
    if (answer.answer_text) return answer.answer_text
    const index = options.findIndex((o) => o.id === answer.selected_option_id)
    if (index >= 0) return `${String.fromCharCode(65 + index)}. ${options[index].text}`
    return answer.selected_option_id ? 'Option selected' : '—'
  }

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 className="text-lg font-semibold text-[#c8a84b]" style={{ fontFamily: 'Cinzel, serif' }}>
          Answers
        </h3>
        {!live && (
          <p className="text-sm text-[#9d8a5e]">
            {correctCount} correct · {wrongCount} wrong
          </p>
        )}
      </div>
      <ul className="flex flex-col gap-2">
        {rows.map(({ answer, correct }, i) => {
          const name = players.find((p) => p.id === answer.session_player_id)?.display_name ?? 'Player'
          const busy = !!loading[answer.id]
          const hint = answer.hint_index_at_submission
          return (
            <li
              key={answer.id}
              className={`flex items-center gap-3 rounded border-l-4 bg-[#0c0f18] py-2 pl-3 pr-2 transition-colors ${
                live || correct === null ? 'border-[#7a5c1c]' : correct ? 'border-green-600' : 'border-red-800'
              }`}
            >
              <span className="w-5 shrink-0 text-center text-sm font-bold tabular-nums text-[#6b5e42]">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-lg font-bold leading-snug text-[#e8d5a0]">{answerLabel(answer)}</p>
                <p className="text-sm text-[#9d8a5e]">
                  {name}
                  {question.type === 'PROGRESSIVE_HINTS' && hint != null && (
                    <> · {hint === 0 ? 'before hints' : `after hint ${hint}`}</>
                  )}
                </p>
              </div>
              {!live && (
                <>
                  <span
                    className={`shrink-0 text-lg font-bold tabular-nums ${
                      answer.points_awarded > 0 ? 'text-green-400' : answer.points_awarded < 0 ? 'text-red-400' : 'text-[#9d8a5e]'
                    }`}
                  >
                    {busy ? '…' : formatSigned(answer.points_awarded)}
                  </span>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      aria-label={`Mark ${name}'s answer correct`}
                      aria-pressed={correct === true}
                      title="Correct"
                      disabled={busy}
                      onClick={() => onOverride(answer, true)}
                      className={`${iconButton} ${
                        correct === true
                          ? 'border-green-700 bg-green-900/50 text-green-400'
                          : `${inactiveButton} hover:border-green-700 hover:text-green-400`
                      }`}
                    >
                      <Check className="h-5 w-5" />
                    </button>
                    <button
                      aria-label={`Mark ${name}'s answer wrong`}
                      aria-pressed={correct === false}
                      title="Wrong"
                      disabled={busy}
                      onClick={() => onOverride(answer, false)}
                      className={`${iconButton} ${
                        correct === false
                          ? 'border-red-800 bg-red-950/60 text-red-400'
                          : `${inactiveButton} hover:border-red-800 hover:text-red-400`
                      }`}
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                </>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
