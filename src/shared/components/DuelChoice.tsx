import { DUEL_CHOICES } from '@/shared/lib/questions'

interface Props {
  label: (value: number) => string
  disabled: boolean
  /** Values that cannot be chosen */
  blocked?: number[]
  onChoose: (value: number) => void
}

/** Three big buttons, for the attacker's stake (1-3) or the defender's question (A-C) */
export function DuelChoice({ label, disabled, blocked = [], onChoose }: Props) {
  return (
    <div className="grid grid-cols-3 gap-3">
      {DUEL_CHOICES.map((value) => (
        <button
          key={value}
          type="button"
          disabled={disabled || blocked.includes(value)}
          onClick={() => onChoose(value)}
          className="rounded border-2 border-[#7a5c1c] bg-[#10131e] py-4 text-3xl font-black text-[#c8a84b] transition-all hover:border-[#f0c040] hover:text-[#f0c040] disabled:opacity-50 disabled:hover:border-[#7a5c1c] disabled:hover:text-[#c8a84b]"
        >
          {label(value)}
        </button>
      ))}
    </div>
  )
}
