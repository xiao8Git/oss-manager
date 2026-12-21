import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const credentials = {
  MAC_CERTIFICATE_P12_BASE64: Buffer.from('test certificate').toString('base64'),
  MAC_CERTIFICATE_PASSWORD: 'test-password',
  APPLE_API_KEY_P8_BASE64: Buffer.from('test API key').toString('base64'),
  APPLE_API_KEY_ID: 'EXAMPLEKEY',
  APPLE_API_ISSUER_ID: '00000000-0000-0000-0000-000000000000'
}

// Exercise the orchestration without a real keychain, network, or Apple credentials.
function sign(t, settings) {
  const root = mkdtempSync(join(tmpdir(), 'mac-signing-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dmg = join(root, 'CloudDock.dmg')
  const output = join(root, 'output')
  writeFileSync(dmg, 'original')
  writeFileSync(output, '')
  const commands = {
    hdiutil: `if [[ $1 == attach ]]; then
      mkdir -p "$6/CloudDock.app"; ln -sf /Applications "$6/Applications"
    elif [[ $1 == detach ]]; then
      rm -f "$3/Applications"; rmdir "$3/CloudDock.app"
    elif [[ $1 == create ]]; then printf signed > "\${!#}"; fi`,
    ditto: 'mkdir -p "$2/CloudDock.app"',
    plutil: 'if [[ "$2" == CFBundleIdentifier ]]; then echo io.clouddock.manager; else echo 1.1.0; fi',
    codesign: `case "$1" in
      --display) echo "Authority=Developer ID Application: Test (runtime) Timestamp=now" ;;
      --dryrun)
        [[ -f "$RUNNER_TEMP/visible" && "\${BLOCK_PRIVATE_KEY:-}" != true ]] || exit 1
        touch "$RUNNER_TEMP/preflight" ;;
      --sign) [[ -f "$RUNNER_TEMP/preflight" && "$*" != *"--keychain"* ]] ;;
    esac`,
    security: `case "$1" in
      list-keychains)
        if [[ "$#" == 3 ]]; then
          printf '    "/test/keychain one"\\n    "/test/second"\\n'
        elif [[ "$5" == */signing.keychain-db ]]; then
          [[ "$6" == "/test/keychain one" && "$7" == "/test/second" ]] || exit 1
          touch "$RUNNER_TEMP/visible"
        else
          [[ "$5" == "/test/keychain one" && "$6" == "/test/second" && "$#" == 6 ]] || exit 1
          rm "$RUNNER_TEMP/visible"
        fi ;;
      find-identity)
        if [[ "$#" == 5 || ( -f "$RUNNER_TEMP/visible" && "\${HIDE_IDENTITY:-}" != true ) ]]; then
          printf '1) %040d "Developer ID Application: Test"\\n' 1
        fi ;;
    esac`,
    node: '[[ -f "$RUNNER_TEMP/preflight" && "$#" == 3 && -z "${MAC_CERTIFICATE_PASSWORD:-}${APPLE_API_KEY_P8_BASE64:-}" ]]',
    xcrun: `if [[ $1 == notarytool ]]; then
      printf '{"status":"%s"}' "$NOTARY_STATUS"
    elif [[ $2 == staple ]]; then echo stapled >> "$RUNNER_TEMP/steps"
    elif [[ $2 == validate ]]; then grep -q stapled "$RUNNER_TEMP/steps"; fi`,
    spctl: '[[ "${BLOCK_GATEKEEPER:-}" != true ]]'
  }
  for (const [name, body] of Object.entries(commands)) {
    writeFileSync(join(root, name), '#!/bin/bash\nset -eu\n' + body + '\n', { mode: 0o700 })
  }
  const result = spawnSync('/bin/bash', ['scripts/sign-macos.sh', dmg], {
    encoding: 'utf8',
    env: { PATH: root + ':/bin:/usr/bin', RUNNER_TEMP: root, GITHUB_OUTPUT: output, TAG: 'v1.1.0', ...settings }
  })
  const log = result.stdout + result.stderr
  for (const secret of Object.values(credentials)) assert.ok(!log.includes(secret))
  assert.ok(!readdirSync(root).some(file => file.startsWith('clouddock-sign.')))
  assert.ok(!readdirSync(root).includes('visible'), 'must restore the keychain list even after a failure')
  return { log, status: result.status, output: readFileSync(output, 'utf8'), image: readFileSync(dmg, 'utf8') }
}

test('macOS 发布 · 无凭据时保留临时签名，强制签名或凭据不全时阻止发布', { skip: process.platform === 'win32' }, t => {
  const unsigned = sign(t, {})
  assert.equal(unsigned.status, 0)
  assert.equal(unsigned.output, 'signed=false\n')
  assert.match(sign(t, { MAC_SIGNING_REQUIRED: 'true' }).log, /Missing macos-signing secrets/)
  assert.match(sign(t, { MAC_CERTIFICATE_PASSWORD: credentials.MAC_CERTIFICATE_PASSWORD }).log, /APPLE_API_KEY_ID/)
})

test('macOS 发布 · 只在临时钥匙串中可见或私钥不可用时停止签名', { skip: process.platform !== 'darwin' }, t => {
  for (const [setting, message] of [['HIDE_IDENTITY', /not visible/], ['BLOCK_PRIVATE_KEY', /private key/]]) {
    const failed = sign(t, { ...credentials, [setting]: 'true' })
    assert.notEqual(failed.status, 0)
    assert.match(failed.log, message)
    assert.equal(failed.image, 'original')
  }
})

test('macOS 发布 · 仅公证通过且 Gatekeeper 认可后替换 DMG（模拟 Apple 服务）', { skip: process.platform !== 'darwin' }, t => {
  for (const settings of [{ NOTARY_STATUS: 'Invalid' }, { NOTARY_STATUS: 'Accepted', BLOCK_GATEKEEPER: 'true' }]) {
    const failed = sign(t, { ...credentials, ...settings })
    assert.notEqual(failed.status, 0)
    assert.equal(failed.image, 'original')
    assert.equal(failed.output, '')
  }
  const accepted = sign(t, { ...credentials, NOTARY_STATUS: 'Accepted' })
  assert.equal(accepted.status, 0, accepted.log)
  assert.equal(accepted.output, 'signed=true\n')
  assert.equal(accepted.image, 'signed')
})
