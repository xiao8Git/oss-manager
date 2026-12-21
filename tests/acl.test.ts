import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Provider } from '../shared/model'
import { changeError, ownerGrant, type AclRef, type Grant } from '../shared/acl'
import { createApp } from '../server/app'
import { grantAcl } from '../server/providers/grants'
import { aclServer, testBucket, testObject } from './acl-server'

async function fixture(t: TestContext, provider: Provider) {
  const service = await aclServer(provider)
  t.after(service.close)
  const root = await mkdtemp(join(tmpdir(), 'clouddock-acl-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const app = await createApp({ root, samples: resolve('assets/samples') })
  t.after(() => app.close())
  const profile = await app.invoke('save', service.config)
  const ref = { profileId: profile.id, bucket: testBucket }
  const bucket: AclRef = { ...ref, scope: 'bucket' }
  const object: AclRef = { ...ref, scope: 'object', key: testObject }
  return { ...service, app, bucket, object }
}

for (const provider of ['aliyun', 'tencent', 'huawei', 'aws', 'jdcloud', 'ctyun', 's3'] as const) {
  test(provider + ' · SDK 读写桶和对象 ACL 仅使用对应资源的 ?acl，不触碰对象内容', { timeout: 25000 }, async t => {
    const { app, bucket, object, owner, writes, state } = await fixture(t, provider)
    for (const target of [bucket, object]) {
      const initial = await app.invoke('getAcl', target)
      assert.equal(initial.owner, owner)
      assert.equal(initial.mode, 'private')
      const changed = await app.invoke('setAcl', {
        ...target, revision: initial.revision, confirmed: true, change: { mode: 'public-read' }
      })
      assert.equal(changed.warning, undefined)
      assert.equal(changed.state?.mode, 'public-read')
      assert.equal(state[target.scope], 'public-read')
      if (target.scope === 'bucket') assert.equal(state.object, 'private')
      const write = writes().at(-1)!
      assert.equal(write.preset, 'public-read')
      assert.equal(write.path.endsWith('/' + testObject), target.scope === 'object')
      if (provider !== 'aliyun') {
        const user = provider === 'tencent' ? 'qcs::cam::uin/100000000002:uin/100000000002' : 'b'.repeat(64)
        const grants: Grant[] = [ownerGrant(owner), { kind: 'user', id: user, permission: 'READ_ACP' },
          { kind: 'group', id: 'AllUsers', permission: 'READ' }]
        const custom = await app.invoke('setAcl', {
          ...target, revision: changed.state!.revision, confirmed: true, change: { mode: 'custom', grants }
        })
        assert.equal(custom.warning, undefined)
        assert.deepEqual(custom.state?.grants, grants)
        assert.equal(custom.state?.mode, 'custom')
        const xml = writes().at(-1)!
        assert.ok(xml.path.endsWith('/' + testObject) === (target.scope === 'object'))
        assert.ok(xml.body.includes('<ID>' + user + '</ID>'))
        assert.ok(xml.body.includes('READ_ACP'))
        assert.ok(xml.body.includes('AllUsers') || xml.body.includes('Everyone'))
      }
    }
    if (provider === 'aliyun' || provider === 'tencent') {
      const { revision } = await app.invoke('getAcl', object)
      const inherited = await app.invoke('setAcl', { ...object, revision, confirmed: true, change: { mode: 'default' } })
      assert.equal(inherited.state?.mode, 'default')
      assert.equal(writes().at(-1)?.preset, 'default')
    }
    assert.ok(writes().every(w => w.signed && w.acl && w.method === 'PUT'))
    assert.equal(writes().length, provider === 'aliyun' ? 3 : provider === 'tencent' ? 5 : 4)
  })
}

test('ACL 目标不可混用，禁止未确认的修改、越界操作、只读写入、过期版本和移除所有者', async t => {
  const { app, bucket, object, config, state, owner, writes } = await fixture(t, 's3')
  const initial = await app.invoke('getAcl', object)
  const save = { ...object, revision: initial.revision, confirmed: true, change: { mode: 'public-read' } }
  await assert.rejects(app.invoke('getAcl', { ...bucket, key: testObject }), /参数无效/)
  await assert.rejects(app.invoke('getAcl', { ...object, key: 'prefix/' }), /路径无效/)
  await assert.rejects(app.invoke('setAcl', { ...save, key: undefined }), /路径无效/)
  await assert.rejects(app.invoke('setAcl', { ...save, confirmed: false }), /确认/)
  await assert.rejects(app.invoke('setAcl', { ...save, bucket: 'elsewhere' }), /超出/)
  await assert.rejects(app.invoke('setAcl', { ...save, key: 'other.pdf' }), /发生了变化/)
  await assert.rejects(app.invoke('setAcl', { ...save, change: { mode: 'custom', grants: [] } }), /所有者/)
  await assert.rejects(app.invoke('setAcl', { ...save, change: { mode: 'default' } }), /不支持/)
  await assert.rejects(app.invoke('setAcl', { ...save, change: { mode: 'custom', grants: [
    ownerGrant(owner), { kind: 'group', id: 'AllUsers', permission: 'WRITE_ACP' }
  ] } }), /输入完整桶名/)
  const bucketRevision = (await app.invoke('getAcl', bucket)).revision
  const dangerous = { ...bucket, confirmed: true, revision: bucketRevision, change: { mode: 'public-read-write' } }
  await assert.rejects(app.invoke('setAcl', dangerous), /输入完整桶名/)
  await assert.rejects(app.invoke('setAcl', { ...dangerous, confirmName: 'wrong' }), /输入完整桶名/)
  await app.invoke('setAcl', { ...save, change: { mode: 'private' } })
  const ro = await app.invoke('save', { ...config, readOnly: true })
  assert.match((await app.invoke('getAcl', { ...bucket, profileId: ro.id })).locked!, /只读/)
  await assert.rejects(app.invoke('setAcl', { ...save, profileId: ro.id }), /只读/)
  const scoped = await app.invoke('save', { ...config, prefix: 'limited/' })
  assert.match((await app.invoke('getAcl', { ...bucket, profileId: scoped.id })).locked!, /起始目录/)
  await assert.rejects(app.invoke('setAcl', { ...bucket, profileId: scoped.id, confirmed: true,
    revision: bucketRevision, change: { mode: 'public-read' } }), /起始目录/)
  await assert.rejects(app.invoke('getAcl', { ...object, profileId: scoped.id }), /超出/)
  state.object = 'public-read'
  await assert.rejects(app.invoke('setAcl', save), /发生了变化/)
  state.object = 'private'
  await app.invoke('save', { ...config, id: object.profileId, keepCredentials: true, name: '已编辑的连接' })
  await assert.rejects(app.invoke('setAcl', save), /发生了变化/)
  assert.equal(writes().length, 0)
})

test('禁用 ACL、访问受限和不支持的服务会明确提示，不回退到策略或数据修改', async t => {
  const { app, bucket, state, writes } = await fixture(t, 'aws')
  state.disabled = true
  const result = await app.invoke('getAcl', bucket)
  assert.match(result.locked!, /已禁用/)
  await assert.rejects(app.invoke('setAcl', { ...bucket, confirmed: true, revision: result.revision, change: { mode: 'public-read' } }), /已禁用/)
  state.deny = 403
  await assert.rejects(app.invoke('getAcl', bucket), /拒绝/)
  state.deny = 501
  await assert.rejects(app.invoke('getAcl', bucket), /不支持/)
  await assert.rejects(app.invoke('getAcl', { ...bucket, profileId: 'local' }), /不支持/)
  assert.equal(writes().length, 0)
})

test('ACL 写入后读取异常或未生效时不误报成功，不重复提交', async t => {
  const { app, object, state, writes } = await fixture(t, 's3')
  const { revision } = await app.invoke('getAcl', object)
  const save = { ...object, revision, confirmed: true, change: { mode: 'public-read' } }
  state.ignore = true
  assert.match((await app.invoke('setAcl', save)).warning!, /不一致/)
  state.ignore = false
  state.failVerification = true
  assert.match((await app.invoke('setAcl', save)).warning!, /无法重新读取/)
  assert.equal(writes().length, 2)
})

test('OBS 继承与未知授权保持可辨识，拒绝重复条目、对象写入和无效 ID', () => {
  const owner = 'owner'
  const bucket = { bucket: testBucket, scope: 'bucket' as const }
  const user = { Grantee: { ID: owner }, Permission: 'FULL_CONTROL' }
  const data = grantAcl('huawei', bucket, { Owner: { ID: owner }, Grants: [user,
    { Grantee: { URI: 'Everyone' }, Permission: 'READ', Delivered: 'true' }] })
  assert.equal(data.mode, 'custom')
  assert.deepEqual(data.grants[1], { kind: 'group', id: 'AllUsers', permission: 'READ', delivered: true })
  assert.equal(changeError('huawei', 'bucket', owner, data), '')
  const controls = (provider: 's3' | 'tencent', scope: 'bucket' | 'object') =>
    grantAcl(provider, { scope, bucket: testBucket, key: testObject }, { Owner: { ID: owner }, Grants: [user, {
      Grantee: { URI: 'http://' + (provider === 's3' ? 'acs.amazonaws.com' : 'cam.qcloud.com') + '/groups/global/AllUsers' },
      Permission: 'FULL_CONTROL'
    }] })
  assert.equal(controls('s3', 'bucket').mode, 'custom')
  assert.equal(controls('tencent', 'bucket').mode, 'public-read-write')
  assert.equal(controls('tencent', 'object').mode, 'custom')
  assert.match(grantAcl('s3', bucket, { Owner: { ID: owner }, Grants: [user,
    { Grantee: { URI: 'other/AllUsers' }, Permission: 'READ' }] }).locked!, /用户组/)
  assert.throws(() => grantAcl('s3', bucket, { Owner: { ID: owner }, Grants: [{ Permission: 'UNKNOWN' }] }), /无法识别/)
  const control = ownerGrant(owner)
  const check = (g: Grant) => changeError('s3', 'object', owner, { mode: 'custom', grants: [control, g] })
  assert.match(check(control), /重复/)
  assert.match(check({ ...control, id: 'other', permission: 'WRITE' }), /不支持/)
  assert.match(check({ ...control, id: '<bad>' }), /有效/)
})
