import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupUri, matchesAcl, ownerGrant, publicWrite, type AclChange, type Grant } from '../shared/acl'
import { aclJson, parseAclJson } from '../shared/acl-json'
import { readDocument } from '../shared/permission-json'

const id = 'a'.repeat(64)
const guest = 'b'.repeat(64)
const owner = ownerGrant(id)
const group: Grant = { kind: 'group', id: 'AllUsers', permission: 'READ' }

test('ACL JSON · 桶和对象授权表双向转换，保留账号、用户组、OBS 继承和平台 URI', () => {
  for (const provider of ['aws', 'ctyun', 's3', 'jdcloud', 'tencent', 'huawei'] as const) {
    for (const scope of ['bucket', 'object'] as const) {
      const account = provider === 'tencent' ? 'qcs::cam::uin/1:uin/1' : id
      const grants: Grant[] = [ownerGrant(account), { ...group, ...(provider === 'huawei' && scope === 'bucket' && { delivered: true }) },
        { kind: 'user', id: provider === 'tencent' ? 'qcs::cam::uin/1:uin/2' : guest, permission: 'READ_ACP' }]
      const change: AclChange = { mode: 'custom', grants, ...(provider === 'huawei' && scope === 'object' && { delivered: true }) }
      const json = aclJson(provider, account, change)
      const result = JSON.parse(json)
      assert.deepEqual(result.Owner, { ID: account })
      assert.deepEqual(result.Grants[1].Grantee, { Type: 'Group', URI: groupUri(provider, 'AllUsers') })
      result.Owner.DisplayName = '仅用于展示'
      assert.deepEqual(parseAclJson(provider, scope, account, JSON.stringify(result)), change)
    }
  }
})

test('ACL JSON · 仅格式或顺序变化不会触发保存，高风险组权限仍需确认', () => {
  const json = aclJson('s3', id, { mode: 'custom', grants: [group, owner] })
  const data = parseAclJson('s3', 'bucket', id, json)
  assert.ok(matchesAcl({ owner: id, mode: 'public-read', grants: [owner, group] }, data))
  assert.equal(publicWrite(data), false)
  assert.equal(publicWrite(parseAclJson('s3', 'bucket', id, json.replace('"READ"', '"WRITE_ACP"'))), true)
  assert.deepEqual(parseAclJson('aliyun', 'object', id, '{"ACL":"default"}'), { mode: 'default' })
  assert.throws(() => parseAclJson('aliyun', 'bucket', id, json), /仅支持/)
  assert.throws(() => parseAclJson('s3', 'object', id, '{"ACL":"public-read-write"}'), /不支持/)
})

test('ACL JSON · 拒绝策略误填、未知字段、类型混用、所有者变更、重复和不支持的授权', () => {
  const parse = (s: string) => parseAclJson('aws', 'object', id, s)
  const doc = (grants: Grant[]) => aclJson('aws', id, { mode: 'custom', grants })
  const valid = doc([owner, group])
  assert.throws(() => parse('{"Statement":[]}'), /桶策略/)
  assert.throws(() => parse('{"ACL":"private","Grants":[]}'), /不支持/)
  assert.throws(() => parse(valid.replace(id, guest)), /所有者/)
  assert.throws(() => parse(valid.replace('Group', 'CanonicalUser')), /CanonicalUser/)
  assert.throws(() => parse(valid.replace('AllUsers', 'ArbitraryGroup')), /URI/)
  assert.throws(() => parse(valid.replace('READ', 'WRITE')), /不支持/)
  assert.throws(() => parse(valid.replace('READ', 'UNDEFINED')), /Permission/)
  assert.throws(() => parse(valid.replace('URI', 'EmailAddress')), /不支持/)
  assert.throws(() => parse(doc([owner, group, group])), /重复/)
  assert.throws(() => parse(doc([group])), /完全控制/)
  assert.throws(() => parse(doc([owner, { ...group, delivered: true }])), /不支持/)
  assert.throws(() => parse(doc([owner, { ...owner, id: 'invalid' }])), /64 位/)
})

test('权限 JSON · 拒绝重复字段、转义后同名字段、丢失精度的整数和无效语法', () => {
  assert.throws(() => readDocument('{"Statement":[{"Effect":"Deny","Eff\\u0065ct":"Allow"}]}'), /重复字段 Effect/)
  assert.throws(() => readDocument('{"Owner":{},"Owner":{}}'), /重复字段 Owner/)
  assert.throws(() => readDocument('{"Value":123456789012345678901}'), /数字/)
  assert.throws(() => readDocument('{bad}'), /格式错误/)
  assert.deepEqual(readDocument('{"v":"{\\"v\\":1}","nested":[{"v":1},{"v":0}]}'), { v: '{"v":1}', nested: [{ v: 1 }, { v: 0 }] })
})
