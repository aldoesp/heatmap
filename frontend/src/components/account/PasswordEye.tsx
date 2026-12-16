import { useEffect, useRef } from 'react'

type IconProps = { size?: number }

function base(size: number) {
  return {
    'aria-hidden': true as const,
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  }
}

export function PasswordEye({ visible, size = 18 }: IconProps & { visible: boolean }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const pupilRef = useRef<SVGGElement>(null)

  useEffect(() => {
    const svg = svgRef.current
    const pupil = pupilRef.current
    if (!svg || !pupil || !visible) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let frame = 0
    let x = 0
    let y = 0

    const update = () => {
      frame = 0
      const rect = svg.getBoundingClientRect()
      const dx = x - (rect.left + rect.width / 2)
      const dy = y - (rect.top + rect.height / 2)
      const dist = Math.hypot(dx, dy)
      if (dist < 0.5) {
        pupil.style.transform = 'translate(0px, 0px)'
        return
      }
      const max = 3
      const tx = (dx / dist) * max
      const ty = (dy / dist) * max
      pupil.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px)`
    }

    const onMove = (event: PointerEvent) => {
      x = event.clientX
      y = event.clientY
      if (!frame) frame = window.requestAnimationFrame(update)
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      if (frame) window.cancelAnimationFrame(frame)
      pupil.style.transform = ''
    }
  }, [visible])

  return (
    <svg ref={svgRef} {...base(size)} className="password-eye" data-open={visible ? 'true' : 'false'}>
      <g className="password-eye-open">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
        <g ref={pupilRef} className="password-eye-pupil">
          <circle cx="12" cy="12" r="3" />
        </g>
      </g>
      <g className="password-eye-closed">
        <path d="M2 8a10.6 10.6 0 0 0 20 0" />
        <path d="m9 18 .72-3.25" />
        <path d="m15 18-.72-3.25" />
        <path d="m4 15 1.73-2.05" />
        <path d="m20 15-1.73-2.05" />
      </g>
    </svg>
  )
}
