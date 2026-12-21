import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createApp } from '../server/app'
import { parsePolicy, policyKey } from '../shared/policy'
import type { Provider } from '../shared/model'
import { aclServer, testBucket } from './acl-server'
import { hasMinio, minio } from './minio'
import { S3Store } from '../server/providers/s3'

const policy = {
  Version: '2012-10-17',
  Statement: [{ Sid: 'LimitRead', Effect: 'Deny', Principal: '*', Action: 's3:GetObject',
    Resource: 'arn:aws:s3:::' + testBucket + '/internal/*', Condition: { Bool: { 'aws:SecureTransport': 'false' } } }]
}
const text = JSON.stringify(policy)
const confirm = { confirmed: true, confirmName: testBucket }
async function fixture(t: TestContext, provider: Provider = 's3') {
  const service = await aclServer(provider)
  t.after(service.close)
  const root = await mkdtemp(join(tmpdir(), 'clouddock-policy-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const app = await createApp({ root, samples: resolve('assets/samples') })
  t.after(() => app.close())
  const profile = await app.invoke('save', service.config)
  const ref = { profileId: profile.id, bucket: testBucket }
  return { ...service, app, ref }
}

for (const provider of ['aliyun', 'tencent', 'huawei', 'aws', 'jdcloud', 'ctyun', 'minio', 's3'] as const) {
  test(provider + ' · 桶策略读取、创建、回读、去重与显式移除仅使用 ?policy', { timeout: 25000 }, async t => {
    const { app, ref, state, writes } = await fixture(t, provider)
    state.deny = 403
    await assert.rejects(app.invoke('getPolicy', ref), /拒绝/)
    state.deny = 0
    const first = await app.invoke('getPolicy', ref)
    assert.equal(first.text, null)
    const doc = provider === 'aliyun' ? { Version: '1', Statement: [{ Principal: ['100000000001'], Effect: 'Allow',
      Action: ['oss:GetObject'], Resource: ['acs:oss:*:100000000001:' + testBucket + '/test/*'] }] } :
      provider === 'tencent' ? { version: '2.0', Statement: [{ Effect: 'allow', Principal: { qcs: ['qcs::cam::uin/1:uin/2'] },
        Action: ['name/cos:GetObject'], Resource: ['qcs::cos:ap-guangzhou:uid/1250000000:' + testBucket + '/test/*'] }] } :
      provider === 'huawei' ? { Statement: [{ Effect: 'Deny', Principal: '*', Action: ['GetObject'], Resource: testBucket + '/test/*' }] } : policy
    const edit = { ...ref, ...confirm, operation: 'put', text: JSON.stringify(doc, null, 2) }
    const result = await app.invoke('setPolicy', { ...edit, revision: first.revision })
    assert.equal(result.warning, undefined)
    assert.deepEqual(JSON.parse(result.state!.text!), doc)
    assert.equal(writes().length, 1)
    assert.deepEqual(JSON.parse(writes()[0].body), doc)
    await app.invoke('setPolicy', { ...edit, text: JSON.stringify(doc), revision: result.state!.revision })
    assert.equal(writes().length, 1)
    const removed = await app.invoke('setPolicy', { ...ref, ...confirm, operation: 'delete', revision: result.state!.revision })
    assert.equal(removed.state!.text, null)
    assert.deepEqual(writes().map(w => w.method), ['PUT', 'DELETE'])
    assert.ok(writes().every(w => w.signed && w.policy && !w.acl && !w.path.includes('.pdf')))
    assert.deepEqual([state.bucket, state.object], ['private', 'private'])
  })
}

test('策略校验 · 拒绝 ACL、越桶、语法冲突与空授权，保留条件和负向规则', () => {
  const parse = (input: string) => parsePolicy(input, 'aws', testBucket)
  assert.throws(() => parse('{"Grants":[]}'), /ACL/)
  assert.throws(() => parse('{"Statement":[]}'), /至少/)
  assert.throws(() => parse(text.replace(testBucket, 'other-bucket')), /其他桶/)
  assert.throws(() => parse(text.replace('Deny', 'Delete')), /Effect/)
  assert.throws(() => parse(text.replace('"Action"', '"NotAction":"*","Action"')), /只能/)
  assert.throws(() => parse(text.replace('"Principal":"*"', '"Principal":{}')), /不能为空/)
  assert.throws(() => parse(text.replace('internal', 'a'.repeat(20480))), /20 KB/)
  assert.equal(parse(text).deny, 1)
  assert.equal(parse(text.replace('Deny', 'Allow')).broad, 1)
  assert.equal(parse(text.replace('Deny', 'Allow').replace('Principal', 'NotPrincipal').replace('Action', 'NotAction')).broad, 1)
  assert.equal(policyKey(text), policyKey(JSON.stringify({ Statement: policy.Statement, Version: policy.Version })))
  assert.notEqual(policyKey(text), policyKey(text.replace('false', 'true')))
})

test('桶策略 · 缺少确认、只读、限定前缀、连接变化和陈旧版本均禁止提交', async t => {
  const { app, ref, state, config, writes } = await fixture(t)
  const { revision } = await app.invoke('getPolicy', ref)
  const edit = { ...ref, ...confirm, revision, operation: 'put', text }
  await assert.rejects(app.invoke('getPolicy', { ...ref, key: 'any.txt' }))
  await assert.rejects(app.invoke('getPolicy', { ...ref, bucket: 'other-bucket' }), /超出/)
  await assert.rejects(app.invoke('setPolicy', { ...edit, confirmed: false }))
  await assert.rejects(app.invoke('setPolicy', { ...edit, operation: 'delete' }))
  await assert.rejects(app.invoke('setPolicy', { ...edit, confirmName: 'another' }), /完整桶名/)
  await assert.rejects(app.invoke('setPolicy', { ...edit, text: '{"ACL":"private"}' }), /ACL/)
  await assert.rejects(app.invoke('setPolicy', { ...edit, text: text.replace('Deny', 'Other') }), /Effect/)
  for (const [i, override] of [{ readOnly: true }, { prefix: 'scope/' }].entries()) {
    const p = await app.invoke('save', { ...config, ...override, name: '策略受限测试 ' + i })
    const scoped = { ...ref, profileId: p.id }
    const initial = await app.invoke('getPolicy', scoped)
    assert.ok(initial.locked)
    await assert.rejects(app.invoke('setPolicy', { ...edit, ...scoped, revision: initial.revision }), /只读|起始目录/)
  }
  state.policy = text
  await assert.rejects(app.invoke('setPolicy', edit), /发生变化/)
  state.policy = null
  await app.invoke('save', { ...config, id: ref.profileId, keepCredentials: true, name: '更新连接' })
  await assert.rejects(app.invoke('setPolicy', edit), /发生变化/)
  assert.equal(writes().length, 0)
})

test('桶策略 · 区分未配置、无权限、错误的桶和损坏响应，回读失败时不重试写入', async t => {
  const { app, ref, state, writes } = await fixture(t)
  state.missing = 'NoSuchBucket'
  await assert.rejects(app.invoke('getPolicy', ref))
  state.policy = '{}'
  await assert.rejects(app.invoke('getPolicy', ref), /未返回可识别/)
  state.deny = 403
  await assert.rejects(app.invoke('getPolicy', ref), /拒绝/)
  state.deny = 0
  state.policy = text
  const { revision } = await app.invoke('getPolicy', ref)
  const operation = { ...ref, ...confirm, revision, operation: 'delete' }
  state.ignore = true
  assert.match((await app.invoke('setPolicy', operation)).warning!, /不一致/)
  state.ignore = false
  state.failVerification = true
  assert.match((await app.invoke('setPolicy', operation)).warning!, /无法回读/)
  assert.equal(writes().length, 2)
})

test('MinIO 本机实例 · 空测试桶的策略可以创建、回读和移除', { skip: !hasMinio }, async t => {
  const instance = await minio()
  t.after(() => instance.close())
  assert.equal(new URL(instance.config.endpoint).hostname, '127.0.0.1')
  const sdk = new S3Store(instance.config)
  t.after(() => sdk.close())
  await sdk.createBucket(testBucket)
  const root = await mkdtemp(join(tmpdir(), 'clouddock-minio-policy-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const app = await createApp({ root, samples: resolve('assets/samples') })
  t.after(() => app.close())
  const profile = await app.invoke('save', { ...instance.config, bucket: testBucket })
  const ref = { profileId: profile.id, bucket: testBucket }
  const first = await app.invoke('getPolicy', ref)
  assert.equal(first.text, null)
  const doc = { Version: '2012-10-17', Statement: [{ Sid: 'LimitRead', Effect: 'Deny',
    Principal: { AWS: ['*'] }, Action: ['s3:GetObject'], Resource: ['arn:aws:s3:::' + testBucket + '/internal/*'] }] }
  const result = await app.invoke('setPolicy', { ...ref, ...confirm, operation: 'put', text: JSON.stringify(doc), revision: first.revision })
  assert.ok(result.state?.text)
  assert.equal(result.warning, undefined, result.state.text)
  assert.equal(JSON.parse(result.state.text).Statement[0].Effect, 'Deny')
  const removed = await app.invoke('setPolicy', { ...ref, ...confirm, operation: 'delete', revision: result.state.revision })
  assert.equal(removed.state?.text, null)
  assert.deepEqual((await sdk.list(testBucket, { recursive: true, prefix: '', limit: 10 })).objects, [])
})
