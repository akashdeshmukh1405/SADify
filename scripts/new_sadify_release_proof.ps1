[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Apk,
    [Parameter(Mandatory)][string]$Output,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$apkPath = (Resolve-Path -LiteralPath $Apk).Path
$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if (Test-Path -LiteralPath $outputPath) { throw 'Choose a new output path.' }
if (!$env:JAVA_HOME) { $env:JAVA_HOME = 'C:\Program Files\Java\jdk-21' }
. (Join-Path $PSScriptRoot 'Resolve-SadifyAndroidSdk.ps1')
$tools = Get-SadifyAndroidBuildTools -Required @('apksigner.bat','aapt2.exe')
$key = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'SADify-signing\sadify-release.p12'
$hash = (Get-FileHash -LiteralPath $apkPath -Algorithm SHA256).Hash
$verify = & (Join-Path $tools 'apksigner.bat') verify --verbose --print-certs $apkPath
if ($LASTEXITCODE -or @($verify -match '^Signer #\d+ certificate SHA-256 digest:').Count -ne 1 -or
    !($verify -match '^Signer #1 certificate SHA-256 digest: e95449d2870418a2561e37bbc8f4b5012f25788a0a208238327b7c72402cebd9$')) { throw 'APK signature does not match SADify.' }
$badging = & (Join-Path $tools 'aapt2.exe') dump badging $apkPath
if ($LASTEXITCODE) { throw 'APK metadata could not be read.' }
$package = $badging | Select-String "^package: name='com\.sadify\.app' versionCode='([1-9][0-9]*)' versionName='([0-9]+\.[0-9]+\.[0-9]+)'"
$sdkLine = $badging | Select-String "^(?:minSdkVersion|sdkVersion):'([0-9]+)'"
if (!$package -or !$sdkLine) { throw 'Unexpected package, version or minimum Android SDK.' }
$name = $package.Matches[0].Groups[2].Value
$code = $package.Matches[0].Groups[1].Value
$minimumSdk = $sdkLine.Matches[0].Groups[1].Value
if ($CheckOnly) {
    [pscustomobject]@{ APK = $apkPath; VersionName = $name; VersionCode = $code; MinSdk = $minimumSdk; Sha256 = $hash; Output = $outputPath }
    return
}
if (!(Test-Path -LiteralPath $key -PathType Leaf)) { throw 'The original release signing key is required.' }
if (!(Test-Path -LiteralPath (Split-Path -Parent $outputPath) -PathType Container)) { throw 'The proof output directory does not exist.' }
$secret = Read-Host 'Existing SADify keystore password' -AsSecureString
$pointer = [IntPtr]::Zero
$process = $null
try {
    $startInfo = New-Object Diagnostics.ProcessStartInfo
    $startInfo.FileName = Join-Path $env:JAVA_HOME 'bin\java.exe'
    $arguments = @((Join-Path $PSScriptRoot 'SignReleaseProof.java'),$apkPath,$key,$outputPath,$name,$code,$minimumSdk,$hash,'--password-stdin')
    $startInfo.Arguments = ($arguments | ForEach-Object { '"' + $_ + '"' }) -join ' '
    $startInfo.UseShellExecute = $false
    $startInfo.RedirectStandardInput = $true
    $startInfo.RedirectStandardError = $true
    $process = [Diagnostics.Process]::Start($startInfo)
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    try {
        $passwordStream = New-Object IO.StreamWriter($process.StandardInput.BaseStream, (New-Object Text.UTF8Encoding($false)))
        $passwordStream.NewLine = [string][char]10
        for ($i = 0; $i -lt $secret.Length; $i++) {
            $passwordStream.Write([char]([Runtime.InteropServices.Marshal]::ReadInt16($pointer,2*$i) -band 65535))
        }
        $passwordStream.WriteLine()
    } finally { if ($passwordStream) { $passwordStream.Dispose() } else { $process.StandardInput.Close() } }
    $diagnostic = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "Release proof signer failed ($($process.ExitCode)). $diagnostic" }
    if (!(Test-Path -LiteralPath $outputPath -PathType Leaf) -or (Get-Item -LiteralPath $outputPath).Length -eq 0) {
        throw 'No non-empty release proof was created.'
    }
} finally {
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($process) { $process.Dispose() }
    $secret.Dispose()
}
Write-Host "Release proof saved: $outputPath"
