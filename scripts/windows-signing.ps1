# Run on Windows after packaging, before submission, and once more with -Signed on the response.
param([switch]$Signed)

$ErrorActionPreference = 'Stop'
$package = Get-Content -Raw -LiteralPath package.json | ConvertFrom-Json
$version = $package.version
if ($package.productName -cne 'CloudDock' -or $version -cnotmatch '^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$') {
    throw 'Unexpected product or version'
}
if ($env:GITHUB_REF_TYPE -eq 'tag' -and $env:GITHUB_REF_NAME -cne "v$version") {
    throw 'The tag must match package.json before requesting a signature'
}
$exe = "CloudDock-$version-win-x64.exe"
$source = "CloudDock-$version-source.zip"
$original = Join-Path release $exe
$manifest = @(Get-Content -LiteralPath release/SHA256SUMS.txt)
if ($manifest.Count -ne 2) { throw 'Expected exactly two Windows checksums' }
foreach ($name in @($exe, $source)) {
    $file = Get-Item -LiteralPath (Join-Path release $name)
    $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    if (!$file.Length -or $manifest -cnotcontains "$hash  $name") { throw "Checksum mismatch for $name" }
}

$path = if ($Signed) { Join-Path signed $exe } else { $original }
$info = (Get-Item -LiteralPath $path).VersionInfo
if ($info.ProductName -cne 'CloudDock' -or $info.ProductVersion -cne $version) {
    throw "Unexpected product metadata in $path. Expected CloudDock $version"
}
$signature = Get-AuthenticodeSignature -LiteralPath $path
if (!$Signed) {
    if ($signature.Status -ne 'NotSigned') { throw 'Expected the original unsigned portable EXE' }
    if ($env:GITHUB_OUTPUT) {
        "exe=$exe" >> $env:GITHUB_OUTPUT
        "version=$version" >> $env:GITHUB_OUTPUT
    }
    Write-Host "Verified unsigned CloudDock $version and Windows build checksums"
    return
}

if (@(Get-ChildItem -LiteralPath signed -Force).Count -ne 1 -or
    $signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or
    !$signature.TimeStamperCertificate -or !$signature.SignerCertificate -or
    $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -cne 'SignPath Foundation') {
    throw "Expected a valid, time-stamped SignPath Foundation Authenticode signature on $exe"
}
Copy-Item -LiteralPath $path -Destination $original -Force
if ($env:GITHUB_STEP_SUMMARY) {
    "Windows • $exe verified with SignPath Foundation Authenticode signature and timestamp." >> $env:GITHUB_STEP_SUMMARY
}
