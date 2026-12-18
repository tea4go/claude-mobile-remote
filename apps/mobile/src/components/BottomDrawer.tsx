import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DRAWER_MASK_STYLE, DRAWER_SHEET_STYLE } from './ui'
import './BottomDrawer.css'

const EXIT_MS = 260
const DISMISS_VELOCITY = 0.45
const EXPAND_THRESHOLD = 56
const COLLAPSE_THRESHOLD = 64

interface BottomDrawerProps {
  visible: boolean
  onMaskClick?: () => void
  children: ReactNode
  compact?: boolean
  covered?: boolean
}

interface DragSession {
  pointerId: number
  startY: number
  startTime: number
  startHeight: number
  baseHeight: number
  maxHeight: number
  wasExpanded: boolean
  lastOffset: number
  lastHeight: number | null
}

// Keep content mounted through exit so switching between list/detail never flashes.
export default function BottomDrawer({ visible, onMaskClick, children, compact = false, covered = false }: BottomDrawerProps) {
  const [mounted, setMounted] = useState(visible)
  const [entered, setEntered] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [dragOffset, setDragOffset] = useState(0)
  const [dragHeight, setDragHeight] = useState<number | null>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const baseHeightRef = useRef(0)
  const dragRef = useRef<DragSession | null>(null)

  useEffect(() => {
    if (visible) {
      setExpanded(false)
      setDragging(false)
      setDragOffset(0)
      setDragHeight(null)
      dragRef.current = null
      const frame = window.requestAnimationFrame(() => {
        setMounted(true)
        setEntered(true)
      })
      return () => window.cancelAnimationFrame(frame)
    }
    const frame = window.requestAnimationFrame(() => setEntered(false))
    const timer = window.setTimeout(() => {
      setMounted(false)
      setExpanded(false)
      setDragging(false)
      setDragOffset(0)
      setDragHeight(null)
    }, EXIT_MS)
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timer) }
  }, [visible])

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    const sheet = sheetRef.current
    if (!sheet) return
    const target = event.target
    if (dragRef.current || !(target instanceof Element)) return
    // Portals bubble through React even when the target belongs to another drawer.
    if (target.closest('.mobile-drawer-sheet') !== sheet) return
    if (!target.closest('.mobile-sheet-drag-zone, .mobile-sheet-header, .activity-drawer-header, .pending-approval-header')) return
    if (target.closest('button, a, input, textarea, select, [role="button"], [contenteditable]')) return
    const currentHeight = sheet.getBoundingClientRect().height
    if (!expanded) baseHeightRef.current = currentHeight
    const baseHeight = baseHeightRef.current || currentHeight
    const maxHeight = Math.max(baseHeight, Math.min(window.innerHeight * 0.92, window.innerHeight - 36))
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startTime: event.timeStamp || Date.now(),
      startHeight: currentHeight,
      baseHeight,
      maxHeight,
      wasExpanded: expanded,
      lastOffset: 0,
      lastHeight: null,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setDragging(true)
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const session = dragRef.current
    if (!session || session.pointerId !== event.pointerId) return
    const deltaY = event.clientY - session.startY
    if (session.wasExpanded) {
      if (deltaY <= 0) {
        session.lastOffset = 0
        session.lastHeight = session.maxHeight
        setDragOffset(0)
        setDragHeight(session.maxHeight)
        return
      }
      const shrinkRoom = Math.max(0, session.startHeight - session.baseHeight)
      if (deltaY <= shrinkRoom) {
        const nextHeight = session.startHeight - deltaY
        session.lastOffset = 0
        session.lastHeight = nextHeight
        setDragOffset(0)
        setDragHeight(nextHeight)
      } else {
        const overflow = deltaY - shrinkRoom
        const nextOffset = onMaskClick ? overflow : overflow * 0.25
        session.lastOffset = nextOffset
        session.lastHeight = session.baseHeight
        setDragOffset(nextOffset)
        setDragHeight(session.baseHeight)
      }
      return
    }
    if (deltaY < 0) {
      const nextHeight = Math.min(session.maxHeight, session.startHeight - deltaY)
      session.lastOffset = 0
      session.lastHeight = nextHeight
      setDragOffset(0)
      setDragHeight(nextHeight)
    } else {
      const nextOffset = onMaskClick ? deltaY : deltaY * 0.25
      session.lastOffset = nextOffset
      session.lastHeight = null
      setDragOffset(nextOffset)
      setDragHeight(null)
    }
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const session = dragRef.current
    if (!session || session.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
    setDragging(false)
    if (cancelled) {
      setDragOffset(0)
      setDragHeight(null)
      return
    }
    const deltaY = event.clientY - session.startY
    const elapsed = Math.max(1, (event.timeStamp || Date.now()) - session.startTime)
    const velocity = deltaY / elapsed
    const dismissDistance = Math.min(100, Math.max(64, session.baseHeight * 0.3))
    if (session.lastOffset > 0) {
      setDragOffset(0)
      setDragHeight(null)
      if (onMaskClick && (session.lastOffset >= dismissDistance || velocity > DISMISS_VELOCITY)) {
        setExpanded(false)
        onMaskClick()
      } else {
        setExpanded(false)
      }
      return
    }
    if (session.wasExpanded) {
      const shouldCollapse = deltaY >= COLLAPSE_THRESHOLD || velocity > DISMISS_VELOCITY
      setExpanded(!shouldCollapse)
      setDragOffset(0)
      setDragHeight(null)
      return
    }
    const canExpand = session.maxHeight - session.baseHeight > 24
    const shouldExpand = canExpand && (-deltaY >= EXPAND_THRESHOLD || velocity < -DISMISS_VELOCITY)
    setExpanded(shouldExpand)
    setDragOffset(0)
    setDragHeight(null)
  }

  if (!visible && !mounted) return null

  const sheetStyle: CSSProperties = {
    ...DRAWER_SHEET_STYLE,
    ...(compact ? { minHeight: 0 } : {}),
    ...(dragHeight !== null ? { height: `${dragHeight}px` } : expanded ? { height: 'min(92dvh, calc(100dvh - 36px))' } : {}),
    ...(dragOffset > 0 ? { transform: `translate3d(0, ${dragOffset}px, 0)` } : {}),
  }

  const maskStyle: CSSProperties = dragOffset > 0
    ? { ...DRAWER_MASK_STYLE, opacity: Math.max(0.15, 1 - dragOffset / 320), transition: 'none' }
    : DRAWER_MASK_STYLE

  return createPortal(<div className={`mobile-drawer${entered ? ' mobile-drawer--entered' : ''}`} inert={covered || undefined} aria-hidden={covered || undefined}>
    <div className="mobile-drawer-mask" style={maskStyle} onClick={onMaskClick} />
    <div ref={sheetRef} className={`mobile-drawer-sheet${dragging ? ' mobile-drawer-sheet--dragging' : ''}${expanded ? ' mobile-drawer-sheet--expanded' : ''}`} style={sheetStyle}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={event => finishDrag(event, false)}
      onPointerCancel={event => finishDrag(event, true)}
    >
      <div className="mobile-sheet-drag-zone" data-testid="drawer-drag-handle">
        <div className="mobile-sheet-grabber" aria-hidden="true" />
      </div>
      {children}
    </div>
  </div>, document.body)
}
