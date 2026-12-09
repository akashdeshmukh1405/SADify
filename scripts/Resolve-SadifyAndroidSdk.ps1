function Get-SadifyAndroidBuildTools {
    param([Parameter(Mandatory)][string[]]$Required)

    $sdk = $env:ANDROID_HOME
    if (!$sdk) { $sdk = $env:ANDROID_SDK_ROOT }
    if (!$sdk) {
        $properties = Join-Path (Split-Path -Parent $PSScriptRoot) 'android/local.properties'
        if (Test-Path -LiteralPath $properties -PathType Leaf) {
            $setting = Get-Content -LiteralPath $properties | Select-String '^\s*sdk\.dir\s*=\s*(.+)$' | Select-Object -First 1
            if ($setting) {
                $sdk = $setting.Matches[0].Groups[1].Value.Trim().Replace('\:', ':').Replace('\\', '\')
            }
        }
    }
    if (!$sdk) { $sdk = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Android/Sdk' }
    $base = Join-Path $sdk 'build-tools'
    if (!(Test-Path -LiteralPath $base -PathType Container)) { throw "Android build-tools were not found under '$sdk'." }

    $tools = Get-ChildItem -LiteralPath $base -Directory |
        Where-Object {
            if ($_.Name -notmatch '^\d+\.\d+\.\d+(?:-.+)?$') { return $false }
            $directory = $_.FullName
            foreach ($name in $Required) {
                if (!(Test-Path -LiteralPath (Join-Path $directory $name) -PathType Leaf)) { return $false }
            }
            return $true
        } |
        Sort-Object { [version]($_.Name -replace '-.*$', '') } -Descending |
        Select-Object -First 1
    if (!$tools) { throw "A single Android build-tools version must provide: $($Required -join ', ')." }
    return $tools.FullName
}