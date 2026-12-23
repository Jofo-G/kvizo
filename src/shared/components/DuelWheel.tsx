import { SPIN_MS } from '@/shared/hooks/useDuelSpin'
import type { DuelSpin, SessionPlayer } from '@/shared/types'
import type { CSSProperties } from 'react'

const COLORS = ['#7a5c1c', '#1e3a5c', '#5c1f1f', '#3f2a63', '#1f4d36', '#6b3a17']
const FULL_TURNS = 6

interface Props {
  spin: DuelSpin
  players: SessionPlayer[]
  spinning: boolean
}

/** Point on the wheel's edge; 0° is at the top, going clockwise */
function pointAt(degrees: number, radius: number): string {
  const rad = ((degrees - 90) * Math.PI) / 180
  return `${radius * Math.cos(rad)} ${radius * Math.sin(rad)}`
}

function segmentColor(index: number, count: number): string {
  // Avoid the last segment matching the first one it touches
  const isClash = index === count - 1 && index > 0 && index % COLORS.length === 0
  return COLORS[isClash ? 1 : index % COLORS.length]
}

export function DuelWheel({ spin, players, spinning }: Props) {
  const ids = spin.candidate_ids
  const segment = 360 / ids.length
  const winnerIndex = ids.indexOf(spin.winner_id)
  const target = FULL_TURNS * 360 - (winnerIndex + 0.5 + spin.offset) * segment

  const wheelStyle = {
    '--wheel-target': `${target}deg`,
    transform: `rotate(${target}deg)`,
    animation: spinning ? `duel-wheel-spin ${SPIN_MS}ms cubic-bezier(0.12, 0.7, 0.1, 1)` : undefined,
  } as CSSProperties

  return (
    <div className="relative mx-auto w-full max-w-72" role="img" aria-label="Duel wheel">
      <div className="absolute left-1/2 top-0 z-10 h-0 w-0 -translate-x-1/2 border-x-[12px] border-t-[22px] border-x-transparent border-t-[#f0c040] drop-shadow-[0_2px_3px_rgba(0,0,0,0.8)]" />
      <div className="pt-3">
        <div
          key={spin.started_at}
          className="rounded-full motion-reduce:animate-none! shadow-[0_0_25px_rgba(200,168,75,0.35)]"
          style={wheelStyle}
        >
          <svg viewBox="-102 -102 204 204" className="block w-full">
            {ids.map((id, i) => {
              const name = players.find((p) => p.id === id)?.display_name ?? '?'
              const fill = segmentColor(i, ids.length)
              return (
                <g key={id}>
                  {ids.length === 1 ? (
                    <circle r="100" fill={fill} />
                  ) : (
                    <path
                      d={`M 0 0 L ${pointAt(i * segment, 100)} A 100 100 0 0 1 ${pointAt((i + 1) * segment, 100)} Z`}
                      fill={fill}
                      stroke="#080a10"
                    />
                  )}
                  <text
                    transform={`rotate(${(i + 0.5) * segment - 90})`}
                    x="93"
                    textAnchor="end"
                    dominantBaseline="central"
                    fill="#fff8e8"
                    fontSize={ids.length > 16 ? 7 : 10}
                    fontWeight="600"
                  >
                    {name.length > 12 ? `${name.slice(0, 11)}…` : name}
                  </text>
                </g>
              )
            })}
            <circle r="100" fill="none" stroke="#c8a84b" strokeWidth="3" />
            <circle r="12" fill="#10131e" stroke="#f0c040" strokeWidth="2" />
          </svg>
        </div>
      </div>
    </div>
  )
}
