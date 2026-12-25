import { CircleArrowUp, HardDrive, Keyboard, LockKeyhole, Moon, Sun, Monitor, Settings2, ShieldCheck } from 'lucide-react'
import type { Settings } from '../state'
import { mac, pathShortcut } from '../platform'
import { Btn, CheckBox, Field, Modal, Notice } from './ui'
import type { UpdateState } from '../../shared/updates'

export function Preferences({ settings, update, close, desktop, updates, check }: {
  settings: Settings; update: (value: Partial<Settings>) => void; close: () => void; desktop: boolean
  updates: UpdateState; check: () => void
}) {
  return <Modal title="偏好设置" onClose={close} width={500} footer={<Btn tone="primary" onClick={close}>完成</Btn>}>
    <div className="stack settings">
      <h3><Settings2 size={17}/>显示</h3>
      <div className="appearance">{([['light', '浅色', Sun], ['dark', '深色', Moon], ['system', '跟随系统', Monitor]] as const)
        .map(([id, title, Icon]) => <button key={id} aria-pressed={settings.theme === id} onClick={() => update({ theme: id })}>
          <Icon size={19}/>{title}</button>)}</div>
      <CheckBox checked={settings.compact} onChange={e => update({ compact: e.target.checked })}>紧凑列表</CheckBox>
      <div className="pair">
        <Field label="每页显示"><select value={settings.page} onChange={e => update({ page: Number(e.target.value) })}>
          {[20, 50, 100, 200, 500, 1000].map(n => <option key={n} value={n}>{n} 项</option>)}</select>
        </Field>
        <Field label="同时传输任务数"><select value={settings.parallel} onChange={e => update({ parallel: Number(e.target.value) })}>
          {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} 个</option>)}</select>
        </Field>
      </div>
      <h3><CircleArrowUp size={17}/>软件更新</h3>
      <div className="update-settings">
        <div><strong>CloudDock v{updates.current}</strong>
          <small>{updates.platform === 'win' ? 'Windows x64 便携版' : updates.platform === 'mac' ? 'macOS Universal' :
            desktop ? '桌面版' : '浏览器版'}{settings.skippedVersion && ' · 已跳过 v' + settings.skippedVersion}</small>
        </div>
        <Btn onClick={check}>检查更新</Btn>
      </div>
      {updates.platform && <CheckBox checked={settings.autoUpdate !== false}
        onChange={e => update({ autoUpdate: e.target.checked })}>自动检查 GitHub 正式版更新</CheckBox>}
      <h3><LockKeyhole size={17}/>数据与隐私</h3>
      <p className="muted">本地工作区的所有文件仅保存在当前用户的设备上。{desktop ? '记住密钥时使用系统提供的加密服务。' : '浏览器模式仅在本机服务运行期间保留访问密钥。'}</p>
    </div>
  </Modal>
}

export function Help({ close }: { close: () => void }) {
  const keys = [
    ['打开 / 预览', mac ? '⌘↓' : 'Enter'], ['返回上级目录', mac ? '⌘↑' : 'Backspace'], ['搜索前缀', '/'],
    ['编辑路径', pathShortcut], ['全选本页', mac ? '⌘A' : 'Ctrl + A'], ['重命名', mac ? 'Return' : 'F2'],
    ['刷新列表', mac ? '⌘R' : 'F5'], ['删除所选项', mac ? '⌘⌫' : 'Delete'], ['取消选择', 'Esc']
  ]
  return <Modal title="使用帮助" width={560} onClose={close} footer={<Btn onClick={close} tone="primary">知道了</Btn>}>
    <div className="stack settings">
      <h3><HardDrive size={17}/>管理文件</h3>
      <p>单击名称或双击整行打开文件。勾选多个文件可以批量操作，按住 Shift 可连续选择。拖入文件夹时会保留文件的相对路径。</p>
      <p>默认先列出所有文件夹，再显示文件。大目录可在「搜索范围」关闭「跨页目录优先」以减少列举请求。列标题排序和全选只作用于当前页。</p>
      <p>搜索区分大小写。选择「递归列出子目录」后，输入文件名前缀会逐页搜索当前目录和子目录，可能增加列举请求。输入带 / 的相对路径前缀可缩小范围。</p>
      <p>右键单个文件，选择「HTTP 头与元数据」即可查看、筛选和复制对象属性。查看时不下载文件内容。</p>
      <p>可写连接可选择「修改内容类型」，按扩展名推荐、从常用类型选择或手动输入 MIME 类型。确认保存后会重新读取对象核对结果。</p>
      <h3><ShieldCheck size={17}/>添加云连接</h3>
      <p>选择服务商，填写地域和密钥。若没有列出所有桶的权限，请填写指定存储桶。MinIO 应使用 S3 API 端口。临时凭证的安全令牌在高级选项内。</p>
      <Notice>云端读写和跨云复制可能产生请求与流量费用。跨桶操作经过本机中转，目标文件采用目标桶的默认权限和存储设置。</Notice>
      <h3><LockKeyhole size={17}/>访问地址与权限</h3>
      <p>在桶的操作菜单选择“自定义域名”，输入已绑定的域名。右键单个文件获取签名地址或普通访问地址。分享私有文件时建议使用短期签名地址。</p>
      <p>在桶菜单打开“桶 ACL”，在单个文件的菜单打开“对象 ACL”。可在权限表和 ACL JSON 之间切换，核对完整授权列表。包含 Statement 的策略请在桶菜单的“桶策略 JSON”中编辑。只读连接仅能查看权限。</p>
      <h3><Keyboard size={17}/>文件浏览快捷键</h3>
      <div className="shortcuts">{keys.map(([label, key]) => <div key={key}>{label}<kbd>{key}</kbd></div>)}</div>
    </div>
  </Modal>
}
