import {
  Archive, Braces, File, FileText, Film, HardDrive, Image, Music2, Sheet,
  type LucideProps
} from 'lucide-react'
import type { CSSProperties } from 'react'
import type { ProviderKind, ObjectItem } from '../../shared/model'

export function BucketIcon({ size = 18, strokeWidth = 1.75, ...props }: LucideProps) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...props}>
    <ellipse cx="12" cy="5.8" rx="9" ry="3.2"/>
    <path d="m3 6 1.8 12.3c.6 4 13.8 4 14.4 0L21 6M4 11c3 3.2 13 3.2 16 0"/>
  </svg>
}
export function Brand({ provider, size = 34 }: { provider: ProviderKind; size?: number }) {
  const logos: Record<ProviderKind, React.ReactNode> = {
    local: <HardDrive size={size * .58} strokeWidth={1.9}/>,
    aliyun: <svg viewBox="0 0 32 32" fill="#ff6a00"><path d="M14 6H5a4 4 0 0 0-4 4v12a4 4 0 0 0 4 4h9l-1-3-7-2V11l7-2Zm4 0h9a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4h-9l1-3 7-2V11l-7-2Z"/><path d="M10 14.7h12v2.6H10Z"/></svg>,
    tencent: <svg viewBox="0 0 32 32" fill="none" strokeWidth="3.2" strokeLinecap="round"><path stroke="#176AF6" d="M8 24A6.5 6.5 0 0 1 7 11a9 9 0 0 1 16 .1 6.5 6.5 0 1 1 1.5 13H15"/><path stroke="#09B7F4" d="M7 23 20 11c1.8-1.8 5.5-1 7 .4"/></svg>,
    huawei: <svg viewBox="0 0 32 32" fill="#e72832">{Array.from({ length: 8 }, (_, i) => <path key={i} transform={'rotate(' + (-73.5 + i * 21) + ' 16 23)'} d="M16 22Q10 8 16 2Q22 8 16 22Z"/>)}</svg>,
    jdcloud: <svg viewBox="0 0 32 32"><text x="1" y="23" fontSize="20" fontFamily="Arial" fontWeight="900" fill="#EF2832">JD</text></svg>,
    ctyun: <svg viewBox="0 0 32 32" fill="none" strokeWidth="3.3" strokeLinecap="round"><path stroke="#247bdf" d="M24 24H9a6.5 6.5 0 0 1-1-13 9 9 0 0 1 16-1 7 7 0 1 1 0 14Z"/><path d="M3 15q7 7 17-2" stroke="#47B8ED"/></svg>,
    aws: <svg viewBox="0 0 32 32"><text x="1" y="19" fontSize="16" fill="currentColor" fontFamily="Arial" fontWeight="600">aws</text><path d="M2 21q11 8 25 1M24 21l5-1-1 5" fill="none" stroke="#ff9900" strokeWidth="1.6" strokeLinecap="round"/></svg>,
    minio: <svg viewBox="0 0 32 32" fill="#C72C48"><path d="m1 3 24 11v8L5 9l20 9-24-12Zm22 10c0-5 7-5 7-1l2 3-5-1-1 12-4 5z"/></svg>,
    s3: <BucketIcon size={size * .65} strokeWidth={1.9}/>
  }
  return <span className={'brand-icon ' + provider} style={{ width: size, height: size }}>{logos[provider]}</span>
}
export function formatKind(name: string) {
  const ext = name.toLowerCase().split('.').at(-1) || ''
  if (/^(png|jpg|jpeg|bmp|webp|gif|ico|avif|svg|heic|psd)$/.test(ext)) return { color: '#8362EA', icon: Image }
  if (/^(csv|xls|xlsx|ods|numbers)$/.test(ext)) return { color: '#21AC7C', icon: Sheet }
  if (/^(zip|rar|7z|gz|tar|bz2|xz|zst)$/.test(ext)) return { color: '#F39838', icon: Archive }
  if (/^(json|js|ts|xml|html|css|yaml|yml|py|tsx|jsx|java|go|toml|sh)$/.test(ext)) return { color: '#5683E9', icon: Braces }
  if (/^(pdf|ppt|pptx|key)$/.test(ext)) return { color: '#EF635D', icon: FileText }
  if (/^(mp4|mkv|avi|webm|mov)$/.test(ext)) return { color: '#E36497', icon: Film }
  if (/^(mp3|aac|wav|flac|ogg|m4a)$/.test(ext)) return { color: '#CE64D9', icon: Music2 }
  if (/^(md|txt|doc|docx|rtf|log)$/.test(ext)) return { color: '#3299E9', icon: FileText }
  return { color: '#90A1BF', icon: File }
}
export function ItemIcon({ item, size = 29 }: { item: Pick<ObjectItem, 'key' | 'folder'>; size?: number }) {
  const { color, icon: Symbol } = formatKind(item.key)
  const style = { width: size, height: size, '--file-color': color } as CSSProperties
  return item.folder ? <span aria-hidden className="item-icon folder-icon" style={style}>
    <svg viewBox="0 0 32 32" fill="none">
      <path d="M1.7 7.6c0-1.6 1.2-2.8 2.8-2.8h7.2c1 0 1.7.3 2.4 1l2.1 2.1h11.2c1.6 0 2.9 1.2 2.9 2.8V24c0 1.7-1.2 3-2.9 3H4.5a2.8 2.8 0 0 1-2.8-2.8Z" fill="#F4A62D"/>
      <rect x="3.5" y="10.5" width="25" height="13" rx="1.6" fill="#FFE6A5"/>
      <path d="M1.7 14.1c0-1.1.9-2 2-2h24.6c1.1 0 2 .9 2 2v10.1c0 1.7-1.1 2.9-2.9 2.9H4.6a2.8 2.8 0 0 1-2.9-2.9Z" fill="#FFC34D"/>
      <path d="M2 15c0-1.5.7-2.8 2.4-2.8h23.1c1.8 0 2.5 1.2 2.5 2.8Z" fill="#FFCB5E"/>
    </svg>
  </span> : <span aria-hidden className="item-icon file-icon" style={style}>
    <svg viewBox="0 0 32 32" fill="none" className="paper">
      <path d="M5.2 5.3a3 3 0 0 1 3-3h10l8.6 8.5v16c0 1.7-1.3 3-3 3H8.2a3 3 0 0 1-3-3Z" fill="currentColor"/>
      <path d="M18.2 2.3v5.9a2.6 2.6 0 0 0 2.6 2.6h6z" fill="white" opacity=".52"/>
    </svg>
    <Symbol color="white" strokeWidth={2.25} size={size * .48} />
  </span>
}
