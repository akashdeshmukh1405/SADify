[CmdletBinding()]
param(
    [string]$SigningDirectory = (Join-Path ([Environment]::GetFolderPath('UserProfile')) 'SADify-signing'),
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$VersionName = '1.0.0'
)
try { $Host.UI.RawUI.WindowTitle = 'SADify release signing' } catch {}
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'android/app/build/outputs/apk/release/app-release-unsigned.apk'
if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw 'Build the optimized unsigned release before signing.' }
$SigningDirectory = [IO.Path]::GetFullPath($SigningDirectory)
$projectPrefix = [IO.Path]::GetFullPath($root).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
if ($SigningDirectory.Equals($root, [StringComparison]::OrdinalIgnoreCase) -or $SigningDirectory.StartsWith($projectPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose a signing directory outside the project.'
}

. (Join-Path $PSScriptRoot 'Resolve-SadifyAndroidSdk.ps1')
$tools = Get-SadifyAndroidBuildTools -Required @('apksigner.bat','zipalign.exe')
if (!$env:JAVA_HOME -or !(Test-Path (Join-Path $env:JAVA_HOME 'bin/keytool.exe'))) {
    $env:JAVA_HOME = 'C:/Program Files/Java/jdk-21'
}
$java = Join-Path $env:JAVA_HOME 'bin/java.exe'
if (!(Test-Path -LiteralPath $java -PathType Leaf)) { throw 'Set JAVA_HOME to the installed JDK 21.' }
$apksigner = Join-Path $tools 'apksigner.bat'
$apksignerJar = Join-Path $tools 'lib/apksigner.jar'
if (!(Test-Path -LiteralPath $apksignerJar -PathType Leaf)) {
    $apksignerJar = Join-Path $tools '../framework/apksigner.jar'
}
if (!(Test-Path -LiteralPath $apksignerJar -PathType Leaf)) { throw "apksigner.jar was not found under '$tools'." }
$zipalign = Join-Path $tools 'zipalign.exe'

$key = Join-Path $SigningDirectory 'sadify-release.p12'
if (!(Test-Path -LiteralPath $key -PathType Leaf)) {
    throw "The original SADify release keystore is required at '$key'. Do not overwrite or regenerate it."
}

$aligned = Join-Path $root 'android/build/sadify-release-aligned.apk'
$signed = Join-Path $root ('SADify-v' + $VersionName + '.apk')
if (Test-Path -LiteralPath $signed) {
    throw "Refusing to overwrite existing signed APK at '$signed'."
}

& $zipalign -P 16 -f 4 $source $aligned
if ($LASTEXITCODE -ne 0) { throw 'APK alignment failed.' }

$secret = Read-Host 'Existing SADify keystore password' -AsSecureString
$pointer = [IntPtr]::Zero
$process = $null
try {
    $startInfo = New-Object Diagnostics.ProcessStartInfo
    $startInfo.FileName = $java
    $arguments = @(
        '-Dstdout.encoding=UTF-8',
        '-jar', $apksignerJar,
        'sign',
        '--ks', $key,
        '--ks-key-alias', 'sadify-release',
        '--ks-pass', 'stdin',
        '--v4-signing-enabled', 'false',
        '--out', $signed,
        $aligned
    )
    $startInfo.Arguments = ($arguments | ForEach-Object { '"' + $_ + '"' }) -join ' '
    $startInfo.UseShellExecute = $false
    $startInfo.RedirectStandardInput = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $process = [Diagnostics.Process]::Start($startInfo)
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $passwordStream = $null
    try {
        $passwordStream = New-Object IO.StreamWriter($process.StandardInput.BaseStream, (New-Object Text.UTF8Encoding($false)))
        $passwordStream.NewLine = [string][char]10
        for ($i = 0; $i -lt $secret.Length; $i++) {
            $passwordStream.Write([char]([Runtime.InteropServices.Marshal]::ReadInt16($pointer, 2 * $i) -band 65535))
        }
        $passwordStream.WriteLine()
    } finally {
        if ($passwordStream) { $passwordStream.Dispose() } else { $process.StandardInput.Close() }
    }
    $stdout = $process.StandardOutput.ReadToEnd()
    $stderr = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        if (Test-Path -LiteralPath $signed) { Remove-Item -LiteralPath $signed -Force -ErrorAction SilentlyContinue }
        throw ("APK signing failed ($($process.ExitCode)). " + ($stderr.Trim()))
    }
    if ($stdout) { Write-Host $stdout.Trim() }
} finally {
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($process) { $process.Dispose() }
    $secret.Dispose()
}

$verify = & $apksigner verify --verbose --print-certs $signed
if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
if (@($verify -match '^Signer #\d+ certificate SHA-256 digest:').Count -ne 1 -or
    !($verify -match '^Signer #1 certificate SHA-256 digest: e95449d2870418a2561e37bbc8f4b5012f25788a0a208238327b7c72402cebd9$')) {
    Remove-Item -LiteralPath $signed -Force -ErrorAction SilentlyContinue
    throw 'Signed APK certificate SHA-256 does not match the original v1.0.3 SADify certificate.'
}
$verify | Write-Host
$apkHash = (Get-FileHash -LiteralPath $signed -Algorithm SHA256).Hash
Write-Host ('Signed APK: ' + $signed)
Write-Host ('APK SHA-256: ' + $apkHash)
