import {
  useEffect, useLayoutEffect, useRef, useState, type ReactNode, type MouseEvent,
  type ComponentType, type ButtonHTMLAttributes
} from 'react'
import { createPortal } from 'react-dom'
import {
  Check, ChevronDown, CircleAlert, CircleCheck, Info, LoaderCircle, X, FolderOpen, type LucideProps
} from 'lucide-react'
import { useLatest } from '../state'

export type Icon = ComponentType<LucideProps>
export function Btn({ icon: Icon, tone = '', children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: Icon; tone?: '' | 'primary' | 'danger' | 'flat' | 'quiet' | 'link'
}) {
  return <button type="button" className={['btn', tone, className].join(' ')} {...rest}>
    {Icon && <Icon size={16} />} {children}
  </button>
}
export function IconButton({ icon: Icon, label, className = '', size = 17, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: Icon; label: string; size?: number
}) {
  return <button type="button" aria-label={label} title={label} className={'icon-btn ' + className} {...rest}><Icon size={size} /></button>
}
export function Spinner({ label = '加载中…' }: { label?: string }) {
  return <div className="loading" role="status"><LoaderCircle size={18} className="spin" />{label}</div>
}
export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'error' | 'success' | 'info' | 'warn' }) {
  const Icon = tone === 'info' ? Info : tone === 'success' ? CircleCheck : CircleAlert
  return <div className={'notice ' + tone} role={tone === 'error' ? 'alert' : 'status'}><Icon size={16}/><div>{children}</div></div>
}
export function Empty({ title, description, icon: Icon = FolderOpen, children }: {
  title: string; description?: string; icon?: Icon; children?: ReactNode
}) {
  return <div className="empty">
    <div className="empty-icon"><Icon size={32} strokeWidth={1.65}/></div>
    <strong>{title}</strong>{description && <span>{description}</span>}{children}
  </div>
}
export function Modal({ title, children, footer, onClose, width = 480, busy = false, className = '' }: {
  title: ReactNode; children: ReactNode; footer?: ReactNode; onClose: () => void; width?: number; busy?: boolean; className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const outside = useRef(false)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => el.close()
  }, [])
  return createPortal(<dialog ref={ref} className={'modal ' + className} style={{ width }}
    aria-label={typeof title === 'string' ? title : undefined}
    onCancel={e => { e.preventDefault(); if (!busy) onClose() }}
    onPointerDown={e => { outside.current = e.target === ref.current }}
    onClick={e => { if (!busy && outside.current && e.target === ref.current) onClose() }}>
    <div className="modal-shell">
      <div className="modal-top"><h2>{title}</h2><IconButton icon={X} label="关闭" onClick={onClose} disabled={busy} size={19}/></div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-foot">{footer}</div>}
    </div>
  </dialog>, document.body)
}
export type MenuItem = {
  label: string; icon?: Icon; action: () => void; checked?: boolean; danger?: boolean; disabled?: boolean; divider?: boolean
}
export interface PopupProps { x: number; y: number; items: MenuItem[]; alignRight?: boolean; close: () => void }
export function Popup({ x, y, items, alignRight, close }: PopupProps) {
  const ref = useRef<HTMLDivElement>(null)
  const onClose = useLatest(close)
  useLayoutEffect(() => {
    const el = ref.current!
    const box = el.getBoundingClientRect()
    el.style.left = Math.max(6, Math.min(x - (alignRight ? box.width : 0), window.innerWidth - box.width - 8)) + 'px'
    el.style.top = Math.max(6, Math.min(y, window.innerHeight - box.height - 8)) + 'px'
    const outside = (e: Event) => { if (!el.contains(e.target as Node)) onClose.current() }
    const dismiss = () => onClose.current()
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', outside, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    el.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', outside, true)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
    }
  }, [x, y, alignRight, onClose])
  return createPortal(<div className="popup" ref={ref} role="menu" tabIndex={-1} onKeyDown={e => {
    if (e.key === 'Escape' || e.key === 'Tab') close()
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const list = Array.from(ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      const index = list.indexOf(document.activeElement as HTMLButtonElement)
      list[(index < 0 ? (e.key === 'ArrowUp' ? list.length - 1 : 0) : (index + (e.key === 'ArrowUp' ? -1 : 1) + list.length) % list.length)]?.focus()
    }
  }}>
    {items.map(({ icon: Icon, label, action, disabled, checked, danger, divider }, i) =>
      <div key={i}>
        {divider && <hr/>}
        <button type="button" role="menuitem" disabled={disabled} className={danger ? 'danger-text' : ''} onClick={() => { close(); action() }}>
          {Icon && <Icon size={16}/>}<span>{label}</span>{checked && <Check className="accent" size={15}/>}
        </button>
      </div>)}
  </div>, document.body)
}
export function Menu({ items, children, left = false }: {
  items: MenuItem[]; children: (open: (e: MouseEvent<HTMLElement>) => void) => ReactNode; left?: boolean
}) {
  const [pos, setPos] = useState<{ x: number; y: number }>()
  return <>{children(e => {
    e.stopPropagation()
    const r = e.currentTarget.getBoundingClientRect()
    setPos({ x: left ? r.left : r.right, y: r.bottom + 5 })
  })}{pos && <Popup {...pos} items={items} alignRight={!left} close={() => setPos(undefined)}/>}</>
}

export function Field({ label, children, hint, optional }: { label: string; children: ReactNode; hint?: string; optional?: boolean }) {
  return <label className="field"><span>{label}{optional && <small>选填</small>}</span>{children}{hint && <small>{hint}</small>}</label>
}
export function CheckBox({ children, ...props }: { children: ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <label className="check"><input type="checkbox" {...props}/><span>{children}</span></label>
}
export function More({ children, label = '高级选项' }: { children: ReactNode; label?: string }) {
  const [expanded, setExpanded] = useState(false)
  return <div className="advanced"><button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
    {label}<ChevronDown size={15} className={expanded ? 'flip' : ''}/>
  </button>{expanded && <div className="stack">{children}</div>}</div>
}
export function useToast() {
  const [toast, setToast] = useState<{ text: string; state: 'success' | 'error' | 'info' }>()
  const [notify] = useState(() => (text: string, state: 'success' | 'error' | 'info' = 'success') => setToast({ text, state }))
  useEffect(() => {
    if (!toast) return
    const timeout = setTimeout(() => setToast(undefined), toast.state === 'error' ? 6500 : 3200)
    return () => clearTimeout(timeout)
  }, [toast])
  const popup = toast && <div className="toast">
    <Notice tone={toast.state}>{toast.text}</Notice><IconButton icon={X} label="关闭提示" onClick={() => setToast(undefined)} size={15}/>
  </div>
  return { notify, popup }
}
