import { useEffect, useRef, useState } from 'react'

const INTERVAL = 50

export function usePasswordReveal() {
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const interval = useRef<number | null>(null)
  const restore = useRef<{ focus: boolean; start: number | null; end: number | null; length: number } | null>(null)

  const [visible, setVisible] = useState(false)
  const [animating, setAnimating] = useState(false)
  const [value, setValue] = useState('')
  const [tick, setTick] = useState(0)
  const [settle, setSettle] = useState<number[]>([])

  useEffect(() => () => {
    if (interval.current !== null) window.clearInterval(interval.current)
  }, [])

  function finish() {
    if (interval.current !== null) {
      window.clearInterval(interval.current)
      interval.current = null
    }
    const input = inputRef.current
    const state = restore.current
    restore.current = null
    busy.current = false
    setAnimating(false)
    if (input && state?.focus) {
      input.focus({ preventScroll: true })
      try {
        input.setSelectionRange(state.start ?? state.length, state.end ?? state.length)
      } catch {
        /* le changement de type peut réinitialiser la sélection */
      }
    }
  }

  function toggle() {
    const input = inputRef.current
    if (!input || busy.current) return

    const target = !visible
    const current = input.value
    if (!current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisible(target)
      return
    }

    busy.current = true
    restore.current = {
      focus: document.activeElement === input,
      start: input.selectionStart,
      end: input.selectionEnd,
      length: current.length,
    }

    const schedule = Array.from(current).map((_, index) => Math.min(index, 8) + 4 + Math.floor(Math.random() * 6))
    const max = schedule.reduce((a, b) => Math.max(a, b), 0)
    const total = max + 3

    setValue(current)
    setSettle(schedule)
    setTick(0)
    setAnimating(true)
    setVisible(target)

    if (interval.current !== null) window.clearInterval(interval.current)
    let count = 0
    interval.current = window.setInterval(() => {
      count += 1
      setTick(count)
      if (count >= total) finish()
    }, INTERVAL)
  }

  return { visible, animating, value, tick, settle, inputRef, toggle }
}
