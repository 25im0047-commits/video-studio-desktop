import { tr } from '../shared/locale'
import { paintMaterial } from '../shared/edit'
import React, { useState, useRef, useEffect, type ReactNode } from 'react'
import { ChevronDown, X, type LucideIcon } from 'lucide-react'
import { st } from './state'
import { clamp } from '../shared/model'
export const cx = (...items: any[]) => items.filter(Boolean).join(' ')
export function Btn({
  icon: Icon,
  label,
  active,
  children,
  small = false,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon
  label?: string
  active?: boolean
  small?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(!children && Icon && 'icon', active && 'active', small && 'small', className)}
      {...props}
    >
      {Icon && <Icon size={small ? 14 : 17} strokeWidth={1.7} />} {children}
    </button>
  )
}
export function Search({
  q,
  set,
  placeholder = tr('検索'),
}: {
  q: string
  set: (s: string) => void
  placeholder?: string
}) {
  return (
    <input
      className="search"
      type="search"
      value={q}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={e => set(e.target.value)}
    />
  )
}
export function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="field">
      <span>{name}</span>
      <div>{children}</div>
    </div>
  )
}
export function Section({
  title,
  children,
  open = true,
  action,
}: {
  title: string
  children: ReactNode
  open?: boolean
  action?: ReactNode
}) {
  const [visible, set] = useState(open)
  return (
    <section className="block">
      <header>
        <button className="bare" onClick={() => set(!visible)}>
          <ChevronDown size={14} style={{ transform: visible ? '' : 'rotate(-90deg)' }} />
          {title}
        </button>
        {action}
      </header>
      {visible && <div className="blockBody">{children}</div>}
    </section>
  )
}
export function NumberBox({
  value,
  onChange,
  min = -100000,
  max = 100000,
  step = 1,
  label,
  unit = '',
  className = '',
}: {
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
  step?: number
  label?: string
  unit?: string
  className?: string
}) {
  const [raw, set] = useState<string | null>(null)
  const norm = (n: number) => +clamp(n, min, max).toFixed(5)
  const change = (s: string) => {
    set(s)
    if (s.trim() && Number.isFinite(+s) && +s >= min && +s <= max) onChange(norm(+s))
  }
  return (
    <div className={'num ' + className} title={label}>
      {label && (
        <span
          onPointerDown={e => {
            const start = e.clientX
            drag(e, x => onChange(norm(value + (x - start) * step)))
          }}
        >
          {label}
        </span>
      )}
      <input
        type="number"
        aria-label={label}
        value={raw ?? Number(value.toFixed(4))}
        min={min}
        max={max}
        step={step}
        onChange={e => change(e.target.value)}
        onBlur={() => {
          if (raw != null && raw !== '' && Number.isFinite(+raw)) onChange(norm(+raw))
          set(null)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      {unit && <i>{unit}</i>}
    </div>
  )
}
export function Select({
  options,
  value,
  onChange,
  label,
}: {
  options: string[] | Record<string, string>
  value: string
  onChange: (v: string) => void
  label?: string
}) {
  return (
    <select value={value} title={label} aria-label={label} onChange={e => onChange(e.target.value)}>
      {(Array.isArray(options) ? options.map(x => [x, x]) : Object.entries(options)).map(([v, t]) => (
        <option key={v} value={v}>
          {t}
        </option>
      ))}
    </select>
  )
}
export function Toggle({
  value,
  onChange,
  label,
}: {
  value: boolean
  onChange: (b: boolean) => void
  label?: string
}) {
  return (
    <button
      aria-label={label}
      title={label}
      role="switch"
      aria-checked={value}
      className={cx('switch', value && 'on')}
      onClick={() => onChange(!value)}
    >
      <span />
    </button>
  )
}
export function Color({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  return (
    <div className="color">
      <input type="color" value={value} onChange={e => onChange(e.target.value)} />
      <input
        key={value}
        defaultValue={value.toUpperCase()}
        maxLength={7}
        onBlur={e => {
          if (/^#[a-f0-9]{6}$/i.test(e.target.value)) onChange(e.target.value)
          else e.target.value = value
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
    </div>
  )
}
export function Dialog({
  title,
  children,
  size = 'normal',
  close = () => st.show(),
  actions,
}: {
  title: string
  children: ReactNode
  size?: string
  close?: () => void
  actions?: ReactNode
}) {
  const el = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = el.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={el}
      className={size}
      onCancel={e => {
        e.preventDefault()
        close()
      }}
      onMouseDown={e => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="dialogFrame">
        <header>
          <strong>{title}</strong>
          <Btn icon={X} label={tr('閉じる')} onClick={close} />
        </header>
        <div className="dialogBody">{children}</div>
        {actions && <footer>{actions}</footer>}
      </div>
    </dialog>
  )
}
export function Empty({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon
  title: string
  children?: ReactNode
}) {
  return (
    <div className="empty">
      <Icon strokeWidth={1.25} size={34} />
      <b>{title}</b>
      {children}
    </div>
  )
}
export function drag(
  e: React.PointerEvent,
  move: (x: number, y: number, ev: PointerEvent) => void,
  done?: (cancel: boolean) => void,
) {
  const pid = e.pointerId
  e.preventDefault()
  e.stopPropagation()
  const handle = (ev: PointerEvent) => {
    if (ev.pointerId === pid) move(ev.clientX, ev.clientY, ev)
  }
  const stop = (ev: Event) => {
    window.removeEventListener('pointermove', handle)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    window.removeEventListener('blur', stop)
    document.body.classList.remove('dragging')
    done?.(ev.type !== 'pointerup')
  }
  document.body.classList.add('dragging')
  window.addEventListener('pointermove', handle)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
  window.addEventListener('blur', stop)
}
export function Wave({ data, from = 0, to = 1 }: { data: number[]; from?: number; to?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!,
      draw = () => {
        const w = (c.width = Math.max(1, Math.min(5000, Math.ceil(c.clientWidth * 2)))),
          h = (c.height = Math.max(2, c.clientHeight * 2)),
          ctx = c.getContext('2d')!
        ctx.fillStyle = getComputedStyle(c).color
        const step = (data.length * (to - from)) / w
        for (let i = 0; i < w; i += 4) {
          let v = 0
          for (let j = 0; j < Math.max(1, Math.ceil(step * 4)); j++)
            v = Math.max(v, data[Math.floor(data.length * from + i * step + j) % data.length] || 0)
          const y = Math.max(1, h * Math.min(1, v ** 0.7))
          ctx.fillRect(i, (h - y) / 2, 2.8, y)
        }
      }
    const ro = new ResizeObserver(draw)
    ro.observe(c)
    draw()
    return () => ro.disconnect()
  }, [data, from, to])
  return <canvas ref={ref} className="wave" />
}
export const setDrag = (e: React.DragEvent, v: any) => {
  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData('application/x-vs', JSON.stringify(v))
}
export const readDrag = (e: React.DragEvent) => {
  const x = e.dataTransfer.getData('application/x-vs')
  return x ? JSON.parse(x) : null
}
export async function drop(e: React.DragEvent, track?: string, f = st.head) {
  e.preventDefault()
  e.stopPropagation()
  const v = readDrag(e)
  if (!v) {
    await st.import([...e.dataTransfer.files], track ? { track, f } : undefined)
    return
  }
  if (v.asset) await st.addAsset(st.assets[v.asset], track, f)
  else if (v.cut) st.joinCut(v.cut, track, f)
  else if (v.template) st.add(v.template.kind, track, f, undefined, undefined, v.template)
  else if (v.kind) st.add(v.kind, track, f, undefined, v.p)
  else if (v.material && st.first) st.update(c => paintMaterial(c, st.part, v.material, true), 'マテリアル')
  else if (v.fx && st.first) st.prop(v.enter ? 'enter' : 'fx', v.fx)
}
