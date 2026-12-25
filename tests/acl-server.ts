import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import { text } from 'node:stream/consumers'
import { draft } from '../shared/providers'
import type { Provider } from '../shared/model'

export const testBucket = 'acl-assets-1250000000'
export const testObject = '年度报告 +%#.pdf'

// A disposable protocol fixture. Bodyless metadata changes must be explicitly
// enabled by a test. All requests are recorded to assert their exact scope.
export async function aclServer(provider: Provider = 's3') {
  const owner = provider === 'tencent' ? 'qcs::cam::uin/100000000001:uin/100000000001' : 'a'.repeat(64)
  const group = provider === 'tencent' ? 'http://cam.qcloud.com/groups/global/AllUsers' : 'http://acs.amazonaws.com/groups/global/AllUsers'
  const ownerEntry = '<Grant><Grantee xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="CanonicalUser"><ID>' +
    owner + '</ID></Grantee><Permission>FULL_CONTROL</Permission></Grant>'
  const config = { ...draft(provider), bucket: testBucket, accessKey: 'fixture-test-access', secretKey: 'fixture-test-secret',
    name: '测试连接', cname: provider === 'aliyun' || provider === 'tencent', pathStyle: !['tencent', 'aliyun'].includes(provider) }
  const requests: { method: string; path: string; acl: boolean; policy: boolean; body: string; preset?: string; signed: boolean }[] = []
  const updates: { headers: IncomingHttpHeaders; metadata: boolean; version: string | null; signed: boolean }[] = []
  const state = {
    headers: {} as Record<string, string>, headStatus: 200,
    enableTypes: false, copyStatus: 200, copyError: false, afterCopy: undefined as (() => void) | undefined,
    bucket: 'private', object: 'private', deny: 0, disabled: false, ignore: false, failVerification: false,
    policy: null as string | null, missing: provider === 'tencent' ? 'NoSuchPolicy' : 'NoSuchBucketPolicy'
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1')
    const body = await text(req)
    const path = decodeURIComponent(url.pathname)
    const method = req.method!
    const q = url.searchParams
    const acl = q.has('acl')
    const policy = q.has('policy')
    const preset = Object.entries(req.headers).find(([key]) => /^x-(?:cos|oss|amz|obs)-(?:object-)?acl$/.test(key))?.[1] as string | undefined
    requests.push({ path, method, body, acl, policy, preset, signed: !!req.headers.authorization })
    res.setHeader('Content-Type', 'application/xml')
    res.setHeader('x-obs-api', '3.0')
    if (method === 'HEAD') {
      if (path.endsWith('.pdf')) res.writeHead(state.headStatus, state.headers)
      return res.end()
    }
    if (state.enableTypes && method === 'PUT' && !acl && !policy && path.endsWith(testObject)) {
      const { authorization, ...headers } = req.headers
      const metadata = q.has('metadata')
      updates.push({ headers, metadata, version: q.get('versionId'), signed: !!authorization || q.has('Signature') })
      if (body || !(metadata || Object.keys(headers).some(h => h.endsWith('-copy-source'))))
        return res.writeHead(400).end('<Error><Code>InvalidRequest</Code></Error>')
      if (state.copyStatus !== 200 || state.copyError) return res.writeHead(state.copyStatus)
        .end('<Error><Code>' + (state.copyStatus === 412 ? 'PreconditionFailed' : 'InternalError') + '</Code></Error>')
      if (!state.ignore) state.headers['Content-Type'] = headers['content-type'] || ''
      state.afterCopy?.()
      if (state.failVerification) state.headStatus = 403
      if (metadata) return res.end()
      return res.end('<CopyObjectResult><LastModified>2026-12-10T00:00:00Z</LastModified><ETag>"fixed"</ETag></CopyObjectResult>')
    }
    if (policy && !acl && !path.endsWith('.pdf')) {
      if (state.deny) return res.writeHead(state.deny).end('<Error><Code>AccessDenied</Code><Message>Policy</Message></Error>')
      if (method === 'GET') {
        if (state.policy === null) return res.writeHead(404).end('<Error><Code>' + state.missing + '</Code><Message>Missing</Message></Error>')
        res.setHeader('Content-Type', 'application/json')
        return res.end(state.policy)
      }
      if (method === 'PUT' || method === 'DELETE') {
        if (!state.ignore) state.policy = method === 'DELETE' ? null : body
        if (state.failVerification) state.deny = 403
        return res.writeHead(provider === 'aliyun' && method === 'PUT' ? 200 : 204).end()
      }
    }
    if (method === 'GET' && q.has('ownershipControls')) {
      return res.end('<OwnershipControls><Rule><ObjectOwnership>' + (state.disabled ? 'BucketOwnerEnforced' : 'ObjectWriter') +
        '</ObjectOwnership></Rule></OwnershipControls>')
    }
    if (method === 'GET' && !acl) {
      return res.end('<ListBucketResult><Name>' + testBucket +
        '</Name><IsTruncated>false</IsTruncated><Contents><Key>' + testObject +
        '</Key><Size>687246</Size><StorageClass>STANDARD</StorageClass><LastModified>2026-12-09T08:00:00Z</LastModified>' +
        '<ETag>"fixed"</ETag></Contents><KeyCount>1</KeyCount></ListBucketResult>')
    }
    if (!acl) return res.writeHead(405).end('<Error><Code>MethodNotAllowed</Code></Error>')
    if (state.deny) return res.writeHead(state.deny).end('<Error><Code>' +
      (state.deny === 403 ? 'AccessDenied' : 'NotImplemented') + '</Code><Message>ACL</Message></Error>')
    const scope = path.endsWith('.pdf') ? 'object' : 'bucket'
    if (method === 'PUT') {
      if (!state.ignore) state[scope] = preset || body
      if (state.failVerification) state.deny = 403
      return res.end()
    }
    const mode = state[scope]
    if (mode.startsWith('<')) return res.end(mode)
    const all = '<Grant><Grantee xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="Group"><URI>' +
      group + '</URI></Grantee><Permission>READ</Permission></Grant>'
    const grants = provider === 'aliyun' ? '<Grant>' + mode + '</Grant>' :
      mode === 'default' ? '' : ownerEntry + (mode === 'public-read' ? all : '')
    if (provider === 'tencent' && mode === 'default') res.setHeader('x-cos-acl', 'default')
    return res.end('<AccessControlPolicy><Owner><ID>' + owner + '</ID><DisplayName>demo</DisplayName></Owner>' +
      '<AccessControlList>' + grants + '</AccessControlList></AccessControlPolicy>')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No port')
  config.endpoint = 'http://127.0.0.1:' + address.port
  return {
    config, requests, updates, owner, state, writes: () => requests.filter(r => !['GET', 'HEAD'].includes(r.method)),
    close() { server.close(); server.closeAllConnections() }
  }
}
