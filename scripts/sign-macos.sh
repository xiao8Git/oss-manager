#!/bin/bash
# Run only on the dedicated release runner. Never pass credentials as script arguments.
set +x
set -euo pipefail
umask 077

fail() { echo "::error::$*" >&2; exit 1; }
keys=(MAC_CERTIFICATE_P12_BASE64 MAC_CERTIFICATE_PASSWORD APPLE_API_KEY_P8_BASE64 APPLE_API_KEY_ID APPLE_API_ISSUER_ID)
missing=()
for key in "${keys[@]}"; do
  if [[ -z "${!key:-}" ]]; then missing+=("$key"); fi
done
case "${MAC_SIGNING_REQUIRED:-false}" in
  true|false) ;;
  *) fail "MAC_SIGNING_REQUIRED must be true or false" ;;
esac
if [[ ${#missing[@]} == ${#keys[@]} && ${MAC_SIGNING_REQUIRED:-false} == false ]]; then
  echo "::warning::No Apple credentials configured. Keeping the ad-hoc Mac build without notarization."
  echo "signed=false" >> "$GITHUB_OUTPUT"
  exit 0
fi
if (( ${#missing[@]} )); then fail "Missing macos-signing secrets: ${missing[*]}"; fi
[[ "$APPLE_API_KEY_ID" =~ ^[A-Za-z0-9]+$ ]] || fail "Invalid APPLE_API_KEY_ID"
[[ "$APPLE_API_ISSUER_ID" =~ ^[[:xdigit:]]{8}(-[[:xdigit:]]{4}){3}-[[:xdigit:]]{12}$ ]] || fail "Invalid APPLE_API_ISSUER_ID"
[[ "$#" == 1 && -f "$1" && ! -L "$1" && "$1" == *.dmg ]] || fail "Expected one verified DMG"
# Keep the certificate and notary credentials out of child process environments.
export -n "${keys[@]}"
dmg=$1
work=$(mktemp -d "${RUNNER_TEMP:?}/clouddock-sign.XXXXXXXX")
keychain="$work/signing.keychain-db"
mount="$work/mount"
volume="$work/volume"
app="$volume/CloudDock.app"
signed="$work/CloudDock.dmg"
mounted=false
keychain_active=false
search_list=("$keychain")
close_keychain() {
  if [[ "$keychain_active" == true ]]; then
    security list-keychains -d user -s "${search_list[@]:1}"
    keychain_active=false
  fi
  if [[ -f "$keychain" ]]; then security delete-keychain "$keychain"; fi
}
attach() {
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mount" "$1"
  mounted=true
}
detach() {
  hdiutil detach -quiet "$mount"
  mounted=false
}
cleanup() {
  close_keychain || echo "::warning::Could not clean up the temporary keychain"
  if [[ "$mounted" == true ]]; then hdiutil detach -quiet "$mount" || return 1; fi
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

mkdir "$mount"
hdiutil verify -quiet "$dmg"
attach "$dmg"
[[ -d "$mount/CloudDock.app" && ! -L "$mount/CloudDock.app" ]] || fail "Missing application bundle"
[[ "$(readlink "$mount/Applications")" == /Applications ]] || fail "Invalid Applications shortcut"
ditto "$mount" "$volume"
detach
codesign --verify --deep --strict "$app"
[[ "$(plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist")" == io.clouddock.manager ]] || fail "Unexpected bundle ID"
version=$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")
[[ "v$version" == "$TAG" ]] || fail "The app version does not match the release tag"

printf '%s' "$MAC_CERTIFICATE_P12_BASE64" | base64 -D > "$work/cert.p12"
unset MAC_CERTIFICATE_P12_BASE64
password=$(openssl rand -hex 32)
# A successful lookup by file alone does not make an identity available to codesign.
# Preserve the runner's search list (including paths with spaces) for chain resolution.
original=$(security list-keychains -d user)
while IFS= read -r entry; do
  if [[ "$entry" =~ \"(.*)\" ]]; then search_list+=("${BASH_REMATCH[1]}"); fi
done <<< "$original"
security create-keychain -p "$password" "$keychain"
keychain_active=true
security list-keychains -d user -s "${search_list[@]}"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$work/cert.p12" -k "$keychain" -P "$MAC_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
unset MAC_CERTIFICATE_PASSWORD
rm "$work/cert.p12"
security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" >/dev/null
unset password
identity=$(security find-identity -v -p codesigning "$keychain" | awk '/"Developer ID Application: / { print $2 }')
[[ "$identity" =~ ^[[:xdigit:]]{40}$ ]] || fail "Expected one valid Developer ID Application identity with its private key"
security find-identity -v -p codesigning | awk -v id="$identity" '$2 == id { found=1 } END { exit !found }' ||
  fail "Developer ID Application is not visible in the user keychain search list"

# Select the exact imported fingerprint throughout, using codesign's normal search path.
codesign --dryrun --force --timestamp=none --sign "$identity" "$app/Contents/MacOS/CloudDock" ||
  fail "codesign cannot use the imported Developer ID private key"
echo "Developer ID Application signing preflight passed"
node scripts/sign-electron.mjs "$app" "$identity"
codesign --verify --deep --strict --all-architectures "$app"
details=$(codesign --display --verbose=4 "$app" 2>&1)
[[ "$details" == *"Authority=Developer ID Application:"* && "$details" == *"(runtime)"* && "$details" == *"Timestamp="* ]] ||
  fail "Missing Developer ID signature, hardened runtime or secure timestamp"

# Keep the original Finder layout. Only the outermost distributed container is notarized.
hdiutil create -quiet -srcfolder "$volume" -volname "CloudDock $version-universal" \
  -fs HFS+ -format UDZO -imagekey zlib-level=9 "$signed"
codesign --sign "$identity" --timestamp --identifier io.clouddock.manager.dmg "$signed"
close_keychain
codesign --verify --strict "$signed"
echo "Developer ID signatures verified. Submitting the DMG to Apple."

printf '%s' "$APPLE_API_KEY_P8_BASE64" | base64 -D > "$work/AuthKey.p8"
unset APPLE_API_KEY_P8_BASE64
auth=(--key "$work/AuthKey.p8" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER_ID")
submitted=true
xcrun notarytool submit "$signed" "${auth[@]}" --wait --timeout 40m --output-format json > "$work/result.json" || submitted=false
jq '{id, status, message}' "$work/result.json"
if [[ "$submitted" != true ]] || ! jq -e '.status == "Accepted"' "$work/result.json" >/dev/null; then
  submission=$(jq -r '.id // empty' "$work/result.json")
  if [[ -n "$submission" ]]; then
    xcrun notarytool log "$submission" "${auth[@]}" | jq '.issues[]? | {severity, path, message}' || true
  fi
  fail "Apple did not accept the DMG. Check the submission status and any issues above."
fi
rm "$work/AuthKey.p8"
for delay in 0 15 45; do
  if (( delay > 0 )); then sleep "$delay"; fi
  if xcrun stapler staple "$signed"; then break; fi
done
xcrun stapler validate "$signed"
codesign --verify --strict "$signed"
hdiutil verify -quiet "$signed"
spctl --assess --type open --context context:primary-signature --verbose=4 "$signed"
attach "$signed"
codesign --verify --deep --strict --all-architectures "$mount/CloudDock.app"
spctl --assess --type execute --verbose=4 "$mount/CloudDock.app"
detach
mv "$signed" "$dmg"
echo "signed=true" >> "$GITHUB_OUTPUT"
