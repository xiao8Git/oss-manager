import { signAsync } from '@electron/osx-sign'

const [app, identity, keychain] = process.argv.slice(2)
if (!app?.endsWith('/CloudDock.app') || !/^[0-9A-F]{40}$/i.test(identity) || !keychain) {
  throw new Error('Expected the CloudDock app, a Developer ID fingerprint and a temporary keychain')
}

// The isolated keychain was checked for exactly one valid Developer ID Application.
// Sign nested frameworks and helpers inside-out, then the main bundle.
await signAsync({
  app, identity, keychain, platform: 'darwin', type: 'distribution',
  identityValidation: false, preAutoEntitlements: false, preEmbedProvisioningProfile: false,
  optionsForFile: file => ({
    hardenedRuntime: true,
    entitlements: file.endsWith('.app') && !/\((GPU|Plugin)\)\.app$/.test(file)
      ? ['com.apple.security.cs.allow-jit'] : []
  })
})
