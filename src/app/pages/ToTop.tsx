import { useEffect, useRef, useState } from 'react'
import { useApp } from '../store'
import { Icon } from '../ui/kit'

/** back to the top: a floating control once the page has scrolled more than a screen down */
export function ToTop() {
  const ref = useRef<HTMLButtonElement>(null)
  const [far, setFar] = useState(false)
  useEffect(() => {
    const scroller = ref.current?.closest('.page') as HTMLElement | null
    if (!scroller) return
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        setFar(scroller.scrollTop > scroller.clientHeight)
      })
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [])
  const toTop = () => {
    const scroller = ref.current?.closest('.page')
    scroller?.scrollTo({ top: 0, behavior: useApp.getState().settings.reduceMotion ? 'auto' : 'smooth' })
  }
  return (
    <button ref={ref} className="icon-btn page__top" type="button" aria-label="Back to the top" onClick={toTop} data-on={far || undefined} tabIndex={far ? 0 : -1}>
      <Icon name="up" />
    </button>
  )
}
