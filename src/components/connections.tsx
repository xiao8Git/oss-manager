import { useState, type FormEvent } from 'react'
import {
  ArrowRight, Check, ChevronRight, CircleCheck, Cloud, Ellipsis, Eye, EyeOff, KeyRound,
  LoaderCircle, PencilLine, Plug, Plus, ShieldCheck, Trash2, Unplug, X
} from 'lucide-react'
import { providerIds, type Profile, type ConnectionInput, type Provider } from '../../shared/model'
import { draft, isS3, providers } from '../../shared/providers'
import { call, message } from '../api'
import { Brand } from './icons'
import { Btn, CheckBox, Field, IconButton, Menu, Modal, More, Notice } from './ui'

export type EditConnection = { provider?: Provider; profile?: Profile }

function ProviderList({ selected, onChoose, large = false }: {
  selected?: Provider; onChoose: (p: Provider) => void; large?: boolean
}) {
  return <div className={'provider-list' + (large ? ' large' : '')}>
    {providerIds.map(id => {
      const spec = providers[id]
      return <button key={id} type="button" aria-label={spec.name + ' ' + spec.product} aria-pressed={selected === id} onClick={() => onChoose(id)}>
        <Brand provider={id} size={large ? 40 : 30}/>
        <span>{spec.name}<small>{spec.product}</small></span>
        {large && <ChevronRight size={17}/>}
        {selected === id && <Check size={13} className="chosen"/>}
      </button>
    })}
  </div>
}

export function Connections({ profiles, current, open, edit, forget }: {
  profiles: Profile[]; current: Profile; open: (id: string) => void; edit: (value: EditConnection) => void; forget: (p: Profile) => void
}) {
  return <main className="page scroll">
    <div className="page-width">
      <div className="page-heading"><div><h1>连接管理</h1><p>保存和切换对象存储连接</p></div>
        <Btn icon={Plus} tone="primary" onClick={() => edit({})}>新建连接</Btn>
      </div>
      <h3 className="subhead">我的连接 <span>{profiles.length}</span></h3>
      <div className="profile-list">{profiles.map(p => {
        const local = p.provider === 'local'
        const spec = providers[p.provider]
        return <div key={p.id} className="profile-card">
          <Brand provider={p.provider} size={45}/>
          <div className="profile-name"><strong>{p.name}{p.id === current.id && <span className="tag blue">当前</span>}{p.readOnly && <span className="tag blue">只读</span>}</strong>
            <span>{local ? '本地示例 · 数据仅保存在本机' : spec.name + ' ' + spec.product + ' · ' + p.region}</span>
          </div>
          <div className="profile-address"><span>{local ? '本机存储' : p.endpoint || spec.endpoint(p.region)}</span>
            <small>{p.bucket ? p.bucket + '/' + p.prefix : '全部存储桶'}</small>
          </div>
          <span className="profile-save">{local ? <><Cloud size={15}/>离线可用</> : p.remembered
            ? <><ShieldCheck size={15}/>已加密保存</> : <><KeyRound size={15}/>仅本次会话</>}</span>
          <Btn icon={ArrowRight} tone="flat" className="enter" onClick={() => open(p.id)}>进入</Btn>
          {local ? <span className="menu-placeholder"/> : <Menu items={[
            { label: '编辑连接', icon: PencilLine, action: () => edit({ profile: p }) },
            { label: '移除连接', icon: Trash2, danger: true, action: () => forget(p) }
          ]}>{show => <IconButton label={'管理 ' + p.name} icon={Ellipsis} onClick={show}/>}</Menu>}
        </div>
      })}</div>
      <h3 className="subhead">快速添加</h3>
      <ProviderList onChoose={provider => edit({ provider })} large/>
      <div className="page-note"><ShieldCheck size={17}/>密钥仅用于本机与所选存储服务通信。建议使用按需授权的子账号或临时凭证。</div>
    </div>
  </main>
}

function prepare({ profile: p, provider }: EditConnection): ConnectionInput {
  if (p && p.provider !== 'local') return {
    ...draft(p.provider), id: p.id, name: p.name, region: p.region, endpoint: p.endpoint, bucket: p.bucket,
    prefix: p.prefix, pathStyle: p.pathStyle, listV1: p.listV1, remembered: p.remembered, readOnly: p.readOnly, cname: p.cname, keepCredentials: true
  }
  return draft(provider || 'aliyun')
}
export function ConnectionDialog({ value, canRemember, close, saved }: {
  value: EditConnection; canRemember: boolean; close: () => void; saved: (p: Profile) => void
}) {
  const [form, setForm] = useState(() => prepare(value))
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState<'test' | 'save'>()
  const [result, setResult] = useState<{ ok: boolean; text: string }>()
  const prev = value.profile
  const spec = providers[form.provider]
  const set = (patch: Partial<ConnectionInput>) => {
    setResult(undefined)
    setForm(v => {
      const next = { ...v, ...patch }
      if (prev && (prev.endpoint !== next.endpoint || prev.region !== next.region || prev.cname !== next.cname)) next.keepCredentials = false
      return next
    })
  }
  const change = (provider: Provider) => {
    if (provider === form.provider || busy) return
    setForm({ ...draft(provider), name: form.name, remembered: form.remembered, readOnly: form.readOnly })
    setVisible(false)
    setResult(undefined)
  }
  const normalized = () => {
    const prefix = form.prefix.trim().replace(/^\/+|\/+$/g, '')
    return {
      ...form, name: form.name.trim() || spec.name + ' ' + spec.product,
      region: form.region.trim(), bucket: form.bucket.trim(), prefix: prefix ? prefix + '/' : '',
      endpoint: form.endpoint.trim()
    }
  }
  const submit = async (type: 'test' | 'save') => {
    if (busy) return
    setBusy(type)
    setResult(undefined)
    try {
      if (type === 'test') {
        const { count } = await call('test', normalized())
        setResult({ ok: true, text: form.bucket ? '连接成功，指定目录可访问。' : '连接成功，可访问 ' + count + ' 个存储桶。' })
      } else {
        const p = await call('save', normalized())
        saved(p)
      }
    } catch (e) { setResult({ ok: false, text: message(e) }) }
    finally { setBusy(undefined) }
  }
  const url = form.endpoint || spec.endpoint(form.region)
  const record = (e: FormEvent) => { e.preventDefault(); void submit('save') }
  return <Modal title={prev ? '编辑连接' : '新建连接'} width={690} onClose={close} busy={!!busy} className="connection-dialog"
    footer={<>
      {result && <Notice tone={result.ok ? 'success' : 'error'}>{result.text}</Notice>}
      <Btn icon={busy === 'test' ? LoaderCircle : result?.ok ? CircleCheck : Plug}
        className={busy === 'test' ? 'working' : ''} onClick={() => submit('test')} disabled={!!busy}>{busy === 'test' ? '正在测试' : '测试连接'}</Btn>
      <span className="spacer"/>
      <Btn onClick={close} disabled={!!busy}>取消</Btn>
      <Btn tone="primary" type="submit" form="connect" className={busy === 'save' ? 'working' : ''}
        icon={busy === 'save' ? LoaderCircle : undefined} disabled={!!busy}>{busy === 'save' ? '正在连接' : '保存并连接'}</Btn>
    </>}>
    <form id="connect" onSubmit={record} autoComplete="off">
      <fieldset disabled={!!busy} className="stack">
        {!prev ? <ProviderList selected={form.provider} onChoose={change}/> :
          <div className="edit-provider"><Brand provider={form.provider}/> {spec.name} {spec.product}</div>}
        <div className="pair">
          <Field label="连接名称"><input placeholder={spec.name + ' ' + spec.product} maxLength={64} value={form.name} onChange={e => set({ name: e.target.value })}/></Field>
          <Field label="地域 Region"><input list="regions" value={form.region} placeholder="选择或输入地域代码" onChange={e => set({ region: e.target.value })}/>
            <datalist id="regions">{spec.regions.map(s => <option key={s} value={s}/>)}</datalist>
          </Field>
        </div>
        <Field label="访问地址 Endpoint" hint={spec.hint}>
          <input placeholder={spec.endpoint(form.region) || 'https://s3.example.com'} value={form.endpoint}
            onChange={e => set({ endpoint: e.target.value })} spellCheck={false}/>
        </Field>
        {/^http:/i.test(url.trim()) && <Notice tone="warn">此地址使用明文 HTTP，请仅在可信的本地网络中使用。</Notice>}
        {form.keepCredentials ? <div className="credential-bar"><KeyRound size={16}/>{prev?.keyHint}{prev?.hasToken && ' · 含临时令牌'}
          <Btn tone="link" onClick={() => set({ keepCredentials: false })}>更换密钥</Btn>
        </div> : <div className="pair">
          <Field label={spec.key || 'Access Key ID'}>
            <input autoComplete="off" placeholder="输入访问密钥 ID" value={form.accessKey} onChange={e => set({ accessKey: e.target.value })}/>
          </Field>
          <Field label={spec.secret || 'Secret Access Key'}>
            <div className="password"><input type={visible ? 'text' : 'password'} autoComplete="new-password"
              placeholder="输入访问密钥" value={form.secretKey} onChange={e => set({ secretKey: e.target.value })}/>
              <IconButton label={visible ? '隐藏密钥' : '显示密钥'} icon={visible ? EyeOff : Eye} onClick={() => setVisible(v => !v)}/>
            </div>
          </Field>
        </div>}
        <div className="pair">
          <Field label="指定存储桶" optional><input placeholder="留空列出所有可访问的桶" value={form.bucket} onChange={e => set({ bucket: e.target.value })}/></Field>
          <Field label="起始目录" optional><input placeholder="例如 assets/images/" value={form.prefix} onChange={e => set({ prefix: e.target.value })}/></Field>
        </div>
        <More>
          {!form.keepCredentials && <Field label="临时安全令牌 Security Token" optional>
            <input type="password" autoComplete="new-password" placeholder="使用临时凭证时填写" value={form.token} onChange={e => set({ token: e.target.value })}/>
          </Field>}
          <div className="check-row">
            {(isS3(form.provider) || form.provider === 'huawei') && <CheckBox checked={form.pathStyle} onChange={e => set({ pathStyle: e.target.checked })}>路径风格访问（Path Style）</CheckBox>}
            {isS3(form.provider) && <CheckBox checked={form.listV1} onChange={e => set({ listV1: e.target.checked })}>使用 ListObjects V1</CheckBox>}
            {['aliyun', 'tencent'].includes(form.provider) && <CheckBox checked={form.cname} onChange={e => set({ cname: e.target.checked })}>管理请求使用桶绑定域名（CNAME）</CheckBox>}
          </div>
        </More>
        <div className="check-row">
          <CheckBox checked={form.readOnly} onChange={e => set({ readOnly: e.target.checked })}>只读模式（禁止写入和删除）</CheckBox>
          {canRemember ? <CheckBox checked={form.remembered} onChange={e => set({ remembered: e.target.checked })}>在此设备上记住密钥（系统加密）</CheckBox>
            : <div className="muted-row"><ShieldCheck size={15}/>密钥仅本次会话有效</div>}
        </div>
      </fieldset>
    </form>
  </Modal>
}

export function ForgetDialog({ profile, close, removed }: { profile: Profile; close: () => void; removed: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function forget() {
    setBusy(true)
    try { await call('forget', { id: profile.id }); removed() }
    catch (e) { setError(message(e)); setBusy(false) }
  }
  return <Modal title="移除连接" onClose={close} busy={busy} footer={<>
    <Btn icon={X} onClick={close}>取消</Btn><Btn tone="danger" icon={Unplug} onClick={forget} disabled={busy}>移除连接</Btn>
  </>}>
    <p>要从本机移除「{profile.name}」及其凭证和收藏吗？云端存储桶和文件将保留。</p>
    {error && <Notice tone="error">{error}</Notice>}
  </Modal>
}
