#Requires -Version 7.0
<#
.SYNOPSIS
自动交付流程的确定性门禁引擎。

.DESCRIPTION
由 Agent Orcha 的 functions/orcha_gate.function.mjs 与 run_project_tests.function.mjs 调用。
控制器不直接运行本脚本；它只根据 Orcha 函数返回的 ok/字段决定流程。
本脚本只做确定性检查和测试执行：OpenSpec 产物校验、测试覆盖、开发是否越权修改、
运行项目测试以及归档变更；不调用 AI，也不控制流程。

.MODE test-command  解析项目测试命令并打印；找不到时退出码为 1。
.MODE product       校验 change 的 OpenSpec 产物（validate --strict + 必要文件）。
.MODE tests         检查 tests.md 是否覆盖 specs 中每个 Scenario。
.MODE ownership     检查开发是否改动了产品/测试阶段拥有的文件，以及 tasks 是否全部完成。
.MODE run-tests     运行项目测试，输出写入 workflow/runs/<change>/test.log。
.MODE archive       校验并归档 change（自动确认，不再询问）。

.PARAMETER Mode
要执行的门禁类型。

.PARAMETER Change
OpenSpec change id。

.PARAMETER SpecCommit
产品阶段提交的 SHA（ownership 模式使用）。

.PARAMETER TestCommit
测试设计阶段提交的 SHA（ownership 模式使用）。

.EXAMPLE
pwsh scripts/auto-gate.ps1 -Mode product -Change add-order-export

.EXAMPLE
pwsh scripts/auto-gate.ps1 -Mode ownership -Change add-order-export -SpecCommit abc1234 -TestCommit def5678

.EXAMPLE
pwsh scripts/auto-gate.ps1 -Mode run-tests -Change add-order-export
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('test-command', 'product', 'tests', 'ownership', 'run-tests', 'archive')]
    [string]$Mode,

    [string]$Change,

    [string]$SpecCommit,

    [string]$TestCommit
)

$ErrorActionPreference = 'Stop'
# Orcha 用 Node child_process 捕获本脚本输出；显式 UTF-8 才能正确传回中文错误信息。
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -Scope Global -ErrorAction SilentlyContinue) {
    $PSNativeCommandUseErrorActionPreference = $false
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$changeDir = Join-Path $repoRoot (Join-Path 'openspec/changes' $Change)
$autoConfigPath = Join-Path $repoRoot 'workflow/auto.config.json'
$runDir = Join-Path $repoRoot (Join-Path 'workflow/runs' $Change)

Set-Location -LiteralPath $repoRoot

function Stop-Gate {
    param([Parameter(Mandatory)][string]$Message)
    Write-Host $Message -ForegroundColor Red
    exit 1
}

function Get-OpenSpecCommand {
    $command = Get-Command openspec -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }

    # 已通过官方安装脚本安装、但当前终端 PATH 还没刷新时的兜底。
    if ($IsWindows -and $env:LOCALAPPDATA) {
        $fallback = Join-Path $env:LOCALAPPDATA 'Programs\openspec\openspec.exe'
        if (Test-Path -LiteralPath $fallback -PathType Leaf) {
            return $fallback
        }
    }

    Stop-Gate '找不到 openspec CLI。请安装并把 openspec 加入 PATH。'
}

function Get-AutoConfig {
    if (-not (Test-Path -LiteralPath $autoConfigPath -PathType Leaf)) {
        return $null
    }
    try {
        return (Get-Content -LiteralPath $autoConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json)
    }
    catch {
        Stop-Gate "无法解析 $autoConfigPath：$($_.Exception.Message)"
    }
}

function Resolve-TestCommand {
    $config = Get-AutoConfig
    if ($null -ne $config -and $config.testCommand -and ([string]$config.testCommand).Trim()) {
        return ([string]$config.testCommand).Trim()
    }

    $wrapper = if ($IsWindows) { 'mvnw.cmd' } else { 'mvnw' }
    if (Test-Path -LiteralPath (Join-Path $repoRoot $wrapper) -PathType Leaf) {
        return if ($IsWindows) { '.\mvnw.cmd test' } else { './mvnw test' }
    }
    if (Test-Path -LiteralPath (Join-Path $repoRoot 'pom.xml') -PathType Leaf) {
        return 'mvn test'
    }

    $gradleWrapper = if ($IsWindows) { 'gradlew.bat' } else { 'gradlew' }
    if (Test-Path -LiteralPath (Join-Path $repoRoot $gradleWrapper) -PathType Leaf) {
        return if ($IsWindows) { '.\gradlew.bat test' } else { './gradlew test' }
    }
    if ((Test-Path -LiteralPath (Join-Path $repoRoot 'build.gradle') -PathType Leaf) -or
        (Test-Path -LiteralPath (Join-Path $repoRoot 'build.gradle.kts') -PathType Leaf)) {
        return 'gradle test'
    }

    if (Test-Path -LiteralPath (Join-Path $repoRoot 'package.json') -PathType Leaf) {
        return 'npm test'
    }

    return $null
}

function Test-SkipSpecs {
    $metadata = Join-Path $changeDir '.openspec.yaml'
    if (-not (Test-Path -LiteralPath $metadata -PathType Leaf)) {
        return $false
    }
    $raw = Get-Content -LiteralPath $metadata -Raw -Encoding UTF8
    return [bool]($raw -match '(?im)^\s*skip_specs:\s*true\s*(#.*)?$')
}

function Get-SpecFiles {
    $specsRoot = Join-Path $changeDir 'specs'
    if (-not (Test-Path -LiteralPath $specsRoot -PathType Container)) {
        return @()
    }
    return @(Get-ChildItem -LiteralPath $specsRoot -Recurse -File -Filter 'spec.md')
}

function Get-ScenarioNames {
    param([Parameter(Mandatory)][string]$SpecFile)
    $names = @()
    foreach ($match in Select-String -LiteralPath $SpecFile -Pattern '^\s*####\s+Scenario:\s*(.+?)\s*$') {
        $name = $match.Matches[0].Groups[1].Value.Trim()
        if ($name) {
            $names += $name
        }
    }
    return $names
}

if ($Mode -ne 'test-command') {
    if ([string]::IsNullOrWhiteSpace($Change)) {
        Stop-Gate "Mode '$Mode' 需要提供 -Change <change-id>。"
    }
    if (-not (Test-Path -LiteralPath $changeDir -PathType Container)) {
        Stop-Gate "找不到 change：openspec/changes/$Change"
    }
}

switch ($Mode) {
    'test-command' {
        $testCommand = Resolve-TestCommand
        if (-not $testCommand) {
            Stop-Gate '无法确定测试命令。请在 workflow/auto.config.json 设置 testCommand，或让项目存在 Maven/Gradle/npm 测试入口。'
        }
        Write-Output $testCommand
        exit 0
    }

    'product' {
        $openspec = Get-OpenSpecCommand
        & $openspec validate $Change --strict
        if ($LASTEXITCODE -ne 0) {
            Stop-Gate "OpenSpec 校验失败：$Change"
        }

        foreach ($required in @('proposal.md', 'tasks.md')) {
            if (-not (Test-Path -LiteralPath (Join-Path $changeDir $required) -PathType Leaf)) {
                Stop-Gate "缺少产物：openspec/changes/$Change/$required"
            }
        }

        $skipSpecs = Test-SkipSpecs
        $specFiles = @(Get-SpecFiles)
        if (-not $skipSpecs -and $specFiles.Count -eq 0) {
            Stop-Gate "缺少 specs/<capability>/spec.md；如果确实不改变规格行为，请在 .openspec.yaml 设置 skip_specs: true。"
        }

        Write-Output "product-gate OK: $Change"
        exit 0
    }

    'tests' {
        $testsPath = Join-Path $changeDir 'tests.md'
        if (-not (Test-Path -LiteralPath $testsPath -PathType Leaf)) {
            Stop-Gate "缺少测试设计：openspec/changes/$Change/tests.md"
        }

        $skipSpecs = Test-SkipSpecs
        $specFiles = @(Get-SpecFiles)
        if ($skipSpecs -and $specFiles.Count -eq 0) {
            Write-Output "tests-gate OK: $Change（skip_specs，无 Scenario 需要覆盖）"
            exit 0
        }
        if ($specFiles.Count -eq 0) {
            Stop-Gate '没有可检查的 specs/*/spec.md，且 change 未设置 skip_specs。'
        }

        $testsText = Get-Content -LiteralPath $testsPath -Raw -Encoding UTF8
        $missing = @()
        foreach ($specFile in $specFiles) {
            foreach ($scenario in @(Get-ScenarioNames -SpecFile $specFile.FullName)) {
                if ($testsText -notmatch [regex]::Escape($scenario)) {
                    $relative = [IO.Path]::GetRelativePath($repoRoot, $specFile.FullName)
                    $missing += "$relative :: $scenario"
                }
            }
        }

        if ($missing.Count -gt 0) {
            Write-Host 'tests.md 未覆盖以下 Scenario：' -ForegroundColor Red
            $missing | ForEach-Object { Write-Host "  - $_" }
            exit 1
        }

        Write-Output "tests-gate OK: $Change"
        exit 0
    }

    'ownership' {
        if (-not $SpecCommit -or -not $TestCommit) {
            Stop-Gate 'ownership 模式需要同时提供 -SpecCommit 和 -TestCommit。'
        }
        foreach ($commit in @($SpecCommit, $TestCommit)) {
            & git rev-parse --verify "$commit^{commit}" 2>$null | Out-Null
            if ($LASTEXITCODE -ne 0) {
                Stop-Gate "无效的提交：$commit"
            }
        }

        $protected = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)

        # 产品阶段提交里的文件：design.md/tasks.md 允许开发在 scope 内调整，其余受保护。
        foreach ($path in @(& git show --name-only --format= $SpecCommit)) {
            if (-not $path) { continue }
            if ($path -match '(^|/)design\.md$' -or $path -match '(^|/)tasks\.md$') { continue }
            [void]$protected.Add($path)
        }

        # 测试设计阶段修改/新增的文件（tests.md、验收测试等）归测试角色所有。
        foreach ($path in @(& git diff --name-only $SpecCommit $TestCommit)) {
            if ($path) { [void]$protected.Add($path) }
        }

        # 开发相对测试基线的改动（包括未提交改动）和未跟踪文件。
        $changed = @(& git diff --name-only $TestCommit)
        $untracked = @(& git ls-files --others --exclude-standard)
        $allChanged = @((@($changed) + @($untracked)) | Where-Object { $_ } | Sort-Object -Unique)

        $violations = @()
        foreach ($path in $allChanged) {
            if ($path -eq "openspec/changes/$Change/proposal.md" -or
                $path -eq "openspec/changes/$Change/tests.md" -or
                $path -like "openspec/changes/$Change/specs/*" -or
                $protected.Contains($path)) {
                $violations += $path
            }
        }

        $tasksPath = Join-Path $changeDir 'tasks.md'
        $unchecked = @()
        if (Test-Path -LiteralPath $tasksPath -PathType Leaf) {
            $unchecked = @(Select-String -LiteralPath $tasksPath -Pattern '^\s*[-*]\s+\[ \]')
        }

        if ($violations.Count -gt 0) {
            Write-Host '开发修改了受保护的文件：' -ForegroundColor Red
            $violations | Sort-Object -Unique | ForEach-Object { Write-Host "  - $_" }
        }
        if ($unchecked.Count -gt 0) {
            Write-Host "tasks.md 仍有 $($unchecked.Count) 项未完成。" -ForegroundColor Red
        }
        if ($violations.Count -gt 0 -or $unchecked.Count -gt 0) {
            exit 1
        }

        Write-Output "ownership-gate OK: $Change"
        exit 0
    }

    'run-tests' {
        $testCommand = Resolve-TestCommand
        if (-not $testCommand) {
            Stop-Gate '无法确定测试命令。请在 workflow/auto.config.json 设置 testCommand，或让项目存在 Maven/Gradle/npm 测试入口。'
        }

        if (-not (Test-Path -LiteralPath $runDir -PathType Container)) {
            [void](New-Item -ItemType Directory -Path $runDir -Force)
        }
        $logPath = Join-Path $runDir 'test.log'

        Write-Output "TEST_COMMAND=$testCommand"
        $global:LASTEXITCODE = 0
        try {
            $output = @(Invoke-Expression $testCommand 2>&1)
            $exitCode = $LASTEXITCODE
        }
        catch {
            $output = @("测试命令执行失败：$($_.Exception.Message)")
            $exitCode = 1
        }

        $output | Set-Content -LiteralPath $logPath -Encoding utf8
        if ($output.Count -gt 0) {
            $output | Select-Object -Last 60 | ForEach-Object { Write-Output $_ }
        }
        Write-Output "TEST_LOG=$logPath"
        Write-Output "TEST_EXIT=$exitCode"
        exit $exitCode
    }

    'archive' {
        $openspec = Get-OpenSpecCommand
        & $openspec validate $Change --strict
        if ($LASTEXITCODE -ne 0) {
            Stop-Gate "归档前校验失败：$Change"
        }
        & $openspec archive $Change --yes
        if ($LASTEXITCODE -ne 0) {
            Stop-Gate "归档失败：$Change"
        }
        Write-Output "archive-gate OK: $Change"
        exit 0
    }
}
