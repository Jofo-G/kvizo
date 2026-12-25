const STAKES = [1, 2, 3]

interface Props {
  disabled: boolean
  onChoose: (points: number) => void
}

/** Three big buttons for the attacker's stake */
export function DuelStakeChoice({ disabled, onChoose }: Props) {
  return (
    <div className="grid grid-cols-3 gap-3">
      {STAKES.map((points) => (
        <button
          key={points}
          type="button"
          disabled={disabled}
          onClick={() => onChoose(points)}
          className="rounded border-2 border-[#7a5c1c] bg-[#10131e] py-4 text-3xl font-black text-[#c8a84b] transition-all hover:border-[#f0c040] hover:text-[#f0c040] disabled:opacity-50"
        >
          {points}
        </button>
      ))}
    </div>
  )
}
