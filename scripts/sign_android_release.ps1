[CmdletBinding()]
param(
    [string]$SigningDirectory = (Join-Path ([Environment]::GetFolderPath('UserProfile')) 'SADify-signing'),
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$VersionName = '1.0.0'
)
$Host.UI.RawUI.WindowTitle = 'SADify release signing'
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'android/app/build/outputs/apk/release/app-release-unsigned.apk'
if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw 'Build the optimized unsigned release before signing.' }
$SigningDirectory = [IO.Path]::GetFullPath($SigningDirectory)
$projectPrefix = [IO.Path]::GetFullPath($root).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
if ($SigningDirectory.Equals($root, [StringComparison]::OrdinalIgnoreCase) -or $SigningDirectory.StartsWith($projectPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose a signing directory outside the project.'
}

$sdk = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Android/Sdk'
$tools = Get-ChildItem -LiteralPath (Join-Path $sdk 'build-tools') -Directory |
    Where-Object { (Test-Path (Join-Path $_.FullName 'apksigner.bat')) -and (Test-Path (Join-Path $_.FullName 'zipalign.exe')) } |
    Sort-Object { [version]($_.Name -replace '-.*$','') } -Descending | Select-Object -First 1
if (!$tools) { throw 'Android build-tools with apksigner and zipalign are required.' }
if (!$env:JAVA_HOME -or !(Test-Path (Join-Path $env:JAVA_HOME 'bin/keytool.exe'))) {
    $env:JAVA_HOME = 'C:/Program Files/Java/jdk-21'
}
$keytool = Join-Path $env:JAVA_HOME 'bin/keytool.exe'
if (!(Test-Path -LiteralPath $keytool)) { throw 'Set JAVA_HOME to the installed JDK.' }
$apksigner = Join-Path $tools.FullName 'apksigner.bat'
$zipalign = Join-Path $tools.FullName 'zipalign.exe'

New-Item -ItemType Directory -Path $SigningDirectory -Force | Out-Null
$key = Join-Path $SigningDirectory 'sadify-release.p12'
if (!(Test-Path -LiteralPath $key)) {
    Write-Host 'Create a long, unique keystore password and store it in your password manager.'
    & $keytool -genkeypair -keystore $key -storetype PKCS12 -alias sadify-release -keyalg RSA -keysize 3072 -sigalg SHA256withRSA -validity 36500 -dname 'CN=SADify Android Release'
    if ($LASTEXITCODE -ne 0) { throw 'Keystore generation did not complete.' }
}

$aligned = Join-Path $root 'android/build/sadify-release-aligned.apk'
$signed = Join-Path $root ('SADify-v' + $VersionName + '.apk')
& $zipalign -P 16 -f 4 $source $aligned
if ($LASTEXITCODE -ne 0) { throw 'APK alignment failed.' }
Write-Host 'Enter the release keystore password again when apksigner prompts.'
& $apksigner sign --ks $key --ks-key-alias sadify-release --v4-signing-enabled false --out $signed $aligned
if ($LASTEXITCODE -ne 0) { throw 'APK signing did not complete.' }
& $apksigner verify --verbose --print-certs $signed
if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
Write-Host ('Signed APK: ' + $signed)
