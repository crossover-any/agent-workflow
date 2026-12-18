[CmdletBinding()]
param(
    [switch]$Force,
    [string]$Version = '2026.409.2324'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$root = Split-Path -Parent $PSScriptRoot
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

function Resolve-NpmCli {
    if ($env:ORCHA_NPM_CLI -and (Test-Path -LiteralPath $env:ORCHA_NPM_CLI)) {
        return [System.IO.Path]::GetFullPath($env:ORCHA_NPM_CLI)
    }
    $candidates = New-Object System.Collections.Generic.List[string]
    foreach ($name in @('npm.cmd', 'npm.ps1', 'npm')) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue
        if ($cmd -and $cmd.Source) {
            $dir = Split-Path -Parent $cmd.Source
            $candidates.Add((Join-Path $dir 'node_modules\npm\bin\npm-cli.js'))
            $candidates.Add((Join-Path $dir '..\lib\node_modules\npm\bin\npm-cli.js'))
        }
    }
    $nodeDir = Split-Path -Parent (Resolve-Node24)
    $candidates.Add((Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js'))
    $candidates.Add((Join-Path $nodeDir '..\lib\node_modules\npm\bin\npm-cli.js'))
    foreach ($candidate in $candidates) {
        $full = [System.IO.Path]::GetFullPath($candidate)
        if (Test-Path -LiteralPath $full) { return $full }
    }
    throw '找不到 npm-cli.js。请安装包含 npm 的 Node 24，或在环境变量 / .env 中设置 ORCHA_NPM_CLI。'
}

$runtime = Join-Path $root '.orcha\runtime'
$cli = Join-Path $runtime 'node_modules\agent-orcha\bin\cli.js'

if ((Test-Path -LiteralPath $cli) -and -not $Force) {
    Write-Output "Agent Orcha 运行时已存在: $cli"
    Write-Output "如需重装，加 -Force。"
} else {
    $node = Resolve-Node24
    $npmCli = Resolve-NpmCli
    New-Item -ItemType Directory -Path $runtime -Force | Out-Null
    Write-Output "安装 agent-orcha@$Version 到 $runtime ..."
    Push-Location $runtime
    try {
        & $node $npmCli install --prefix $runtime --ignore-scripts --no-audit --no-fund "agent-orcha@$Version"
        $installExit = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    if ($installExit -ne 0) {
        Write-Error "npm install 失败（退出码 $installExit）"
        exit $installExit
    }
    if (-not (Test-Path -LiteralPath $cli)) {
        Write-Error "安装后仍找不到 $cli"
        exit 1
    }
    Write-Output "安装完成: $cli"
}

Write-Output ''
Write-Output '下一步：'
Write-Output '1. 复制 .env.example 为 .env，填写模型 provider / base URL / API key / model（以及可选的 MCP 连接变量）。'
Write-Output '2. 在 DSH 会话里直接提出需求；agent-workflow 技能会通过 scripts/orcha-run.ps1 调用 Orcha 工作流。'
Write-Output '3. 或手动启动 Orcha：用 Node 24 运行上面的 cli.js start（WORKSPACE 指向本仓库根）。'
