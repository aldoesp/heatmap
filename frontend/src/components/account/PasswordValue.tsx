const POOL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&@$*'

function scramble(index: number, tick: number) {
  return POOL[(index * 73 + tick * 37 + index * tick * 17) % POOL.length]
}

type PasswordValueProps = {
  value: string
  visible: boolean
  tick: number
  settle: number[]
  active: boolean
}

export function PasswordValue({ value, visible, tick, settle, active }: PasswordValueProps) {
  if (!active) return null
  return (
    <span className="password-value" aria-hidden="true">
      {Array.from(value).map((char, index) => {
        const spinning = tick < (settle[index] ?? 0)
        const target = visible ? (char === ' ' ? '\u00A0' : char) : '•'
        return (
          <span className="flap" key={index}>
            <span className="flap-ghost">{char === ' ' ? '\u00A0' : char}</span>
            <span className="flap-live" key={spinning ? tick : 'settled'}>
              {spinning ? scramble(index, tick) : target}
            </span>
          </span>
        )
      })}
    </span>
  )
}
