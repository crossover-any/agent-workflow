[CmdletBinding()]
param(
    [string]$Requirement,
    [string]$RequirementFile
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$root = Split-Path -Parent $PSScriptRoot

# Load simple KEY=VALUE lines from .env so ORCHA_NODE and friends are available
# to this wrapper. Existing process environment variables win.
$envFile = Join-Path $root '.env'
if (Test-Path -LiteralPath $envFile) {
    foreach ($line in Get-Content -LiteralPath $envFile -ErrorAction SilentlyContinue) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }
        if ($trimmed -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $key = $Matches[1]
            $value = $Matches[2].Trim()
            if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            if (-not [Environment]::GetEnvironmentVariable($key)) {
                [Environment]::SetEnvironmentVariable($key, $value, 'Process')
            }
        }
    }
}

function Resolve-Node24 {
    $candidates = New-Object System.Collections.Generic.List[string]
    if ($env:ORCHA_NODE) { $candidates.Add($env:ORCHA_NODE) }
    $dshNode = Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
    $candidates.Add($dshNode)
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) { $candidates.Add($cmd.Source) }
    $cmd2 = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd2 -and $cmd2.Source) { $candidates.Add($cmd2.Source) }

    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if (-not $candidate) { continue }
        $full = [System.IO.Path]::GetFullPath($candidate)
        if (-not (Test-Path -LiteralPath $full)) { continue }
        try {
            $version = & $full -v 2>$null
            if ($LASTEXITCODE -eq 0 -and $version -match '^v(\d+)\.' -and [int]$Matches[1] -ge 24) {
                return $full
            }
        } catch {
            # try next candidate
        }
    }
    throw '找不到 Node >= 24。请安装 Node 24，或在环境变量 / .env 中设置 ORCHA_NODE 为 node.exe 的完整路径。'
}

if (-not $Requirement -and -not $RequirementFile) {
    Write-Error '用法: pwsh -NoProfile -File scripts/orcha-run.ps1 -RequirementFile <需求文件> 或 -Requirement "<需求>"'
    exit 2
}

try {
    $node = Resolve-Node24
} catch {
    Write-Error $_.Exception.Message
    exit 2
}

$bridge = Join-Path $PSScriptRoot 'orcha-bridge.mjs'
$nodeArgs = @($bridge)
if ($RequirementFile) {
    $nodeArgs += @('--requirement-file', $RequirementFile)
} else {
    $nodeArgs += @('--requirement', $Requirement)
}

Push-Location $root
try {
    & $node @nodeArgs
    $exitCode = $LASTEXITCODE
} catch {
    Write-Error $_.Exception.Message
    $exitCode = 1
} finally {
    Pop-Location
}
exit $exitCode
