#Requires -Version 7.0
<#
.SYNOPSIS
把 skills/ 下的工作流自有技能同步到各个 AI 工具的技能目录。

.DESCRIPTION
唯一源是仓库根目录的 skills/。OpenSpec 自带的 openspec-* 技能由 OpenSpec CLI 管理，
本脚本不会触碰它们。

默认只处理项目级目标（Scope = project）。用户级目录（~/.agents/skills、~/.claude/skills、
~/.zcode/skills）必须通过 -Scope user、-Scope all 或 -Targets 显式选择；交互执行时会先展示
完整计划，确认后才写入。每个目标目录里的 .agent-workflow-managed.json 用来记录本脚本
管理的技能，避免覆盖用户自己的其他技能。

.PARAMETER Scope
project（默认）、user 或 all。使用 -Targets 时本参数被忽略。

.PARAMETER Targets
按 id 选择目标，例如 claude-project,zcode-project。id 见 scripts/skill-targets.json。

.PARAMETER DryRun
只展示同步计划，不写入任何文件。别名：-List。

.PARAMETER Check
只检查已同步副本是否与 skills/ 一致；不一致时退出码为 1。不能与 -DryRun / -Prune / -Force 同时使用。

.PARAMETER Prune
清理 manifest 中记录、但 skills/ 里已经删除的失效受管技能。

.PARAMETER Force
遇到同名但不由本脚本管理的技能时，允许覆盖。默认会跳过并报告冲突。

.PARAMETER Yes
跳过交互确认（用于自动化）。请先自己运行 -DryRun 看过计划。

.EXAMPLE
pwsh scripts/sync-skills.ps1 -DryRun

.EXAMPLE
pwsh scripts/sync-skills.ps1 -Targets claude-project,zcode-project

.EXAMPLE
pwsh scripts/sync-skills.ps1 -Scope user -Yes

.EXAMPLE
pwsh scripts/sync-skills.ps1 -Check -Scope project
#>

[CmdletBinding()]
param(
    [ValidateSet('project', 'user', 'all')]
    [string]$Scope = 'project',

    [string[]]$Targets = @(),

    [Alias('List')]
    [switch]$DryRun,

    [switch]$Check,

    [switch]$Prune,

    [switch]$Force,

    [switch]$Yes
)

$ErrorActionPreference = 'Stop'

$scriptRoot = $PSScriptRoot
$repoRoot = Split-Path -Parent $scriptRoot
$skillsRoot = Join-Path $repoRoot 'skills'
$targetsFile = Join-Path $scriptRoot 'skill-targets.json'
$manifestFileName = '.agent-workflow-managed.json'

function Resolve-TargetPath {
    param([Parameter(Mandatory)][string]$Path)

    $separator = [string][IO.Path]::DirectorySeparatorChar
    $normalized = $Path -replace '[\\/]', $separator

    if ($normalized -eq '~' -or $normalized.StartsWith("~$separator")) {
        $relative = if ($normalized.Length -gt 2) { $normalized.Substring(2) } else { '' }
        return [IO.Path]::GetFullPath((Join-Path $HOME $relative))
    }
    if ([IO.Path]::IsPathRooted($normalized)) {
        return [IO.Path]::GetFullPath($normalized)
    }
    return [IO.Path]::GetFullPath((Join-Path $repoRoot $normalized))
}

function Get-SkillHash {
    param([Parameter(Mandatory)][string]$SkillPath)

    $root = [IO.Path]::GetFullPath($SkillPath)
    $entries = @(
        Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object {
            $relative = [IO.Path]::GetRelativePath($root, $_.FullName) -replace '\\', '/'
            $fileHash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
            "$relative`t$fileHash"
        } | Sort-Object
    )
    $bytes = [Text.Encoding]::UTF8.GetBytes(($entries -join "`n"))
    return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
}

function Read-SkillManifest {
    param([Parameter(Mandatory)][string]$TargetDir)

    $manifestPath = Join-Path $TargetDir $manifestFileName
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
        return $null
    }
    try {
        return (Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json)
    }
    catch {
        throw "无法解析目标清单 $manifestPath ：$($_.Exception.Message)"
    }
}

function Get-ActionLabel {
    param([string]$Action)

    switch ($Action) {
        'add' { return '新增' }
        'update' { return '更新' }
        'unchanged' { return '已一致' }
        'adopt' { return '已一致（接管清单）' }
        'force-update' { return '强制覆盖' }
        'conflict' { return '冲突' }
        default { return $Action }
    }
}

if (-not (Test-Path -LiteralPath $skillsRoot -PathType Container)) {
    throw "找不到 skills/ 目录：$skillsRoot"
}
if (-not (Test-Path -LiteralPath $targetsFile -PathType Leaf)) {
    throw "找不到目标配置：$targetsFile"
}
if ($Check -and ($DryRun -or $Prune -or $Force)) {
    throw '-Check 不能与 -DryRun / -Prune / -Force 同时使用。'
}

$sourceSkills = @(
    Get-ChildItem -LiteralPath $skillsRoot -Directory -Force | Sort-Object Name | ForEach-Object {
        $skillFile = Join-Path $_.FullName 'SKILL.md'
        if (Test-Path -LiteralPath $skillFile -PathType Leaf) {
            [pscustomobject]@{
                Name = $_.Name
                Path = $_.FullName
                Hash = (Get-SkillHash -SkillPath $_.FullName)
            }
        }
        else {
            Write-Warning "跳过技能目录 $($_.Name)：缺少 SKILL.md"
        }
    }
)
if ($sourceSkills.Count -eq 0) {
    throw 'skills/ 下没有找到包含 SKILL.md 的技能。'
}

$config = Get-Content -LiteralPath $targetsFile -Raw -Encoding UTF8 | ConvertFrom-Json
$allTargets = @($config.targets)
$allTargetIds = @($allTargets | ForEach-Object { $_.id })

if ($Targets.Count -gt 0) {
    $unknown = @($Targets | Where-Object { $_ -notin $allTargetIds })
    if ($unknown.Count -gt 0) {
        throw "未知目标：$($unknown -join ', ')。可用目标：$($allTargetIds -join ', ')"
    }
    $selected = @($allTargets | Where-Object { $_.id -in $Targets })
}
else {
    $selected = @($allTargets | Where-Object { $Scope -eq 'all' -or $_.scope -eq $Scope })
}

if ($selected.Count -eq 0) {
    throw "没有匹配的目标（Scope = $Scope）。"
}

if (@($selected | Where-Object { $_.scope -eq 'user' }).Count -gt 0) {
    Write-Host '注意：已选择用户级目录，会作用于本机所有项目。' -ForegroundColor Yellow
}
if (@($selected | Where-Object { $_.scope -eq 'project' }).Count -gt 0) {
    Write-Host "项目根目录：$repoRoot"
}

$selected = @($selected | ForEach-Object {
    [pscustomobject]@{
        Id = $_.id
        Label = if ($_.label) { $_.label } else { $_.id }
        Scope = $_.scope
        Path = $_.path
        ResolvedPath = (Resolve-TargetPath -Path $_.path)
    }
})

$plans = @(
    foreach ($target in $selected) {
        $targetExists = Test-Path -LiteralPath $target.ResolvedPath -PathType Container
        $manifest = if ($targetExists) { Read-SkillManifest -TargetDir $target.ResolvedPath } else { $null }
        $managed = @()
        if ($null -ne $manifest -and $null -ne $manifest.skills) {
            $managed = @($manifest.skills.PSObject.Properties | ForEach-Object { $_.Name })
        }

        $actions = @()
        foreach ($skill in $sourceSkills) {
            $dest = Join-Path $target.ResolvedPath $skill.Name
            $destExists = Test-Path -LiteralPath $dest
            $destIsDir = if ($destExists) { Test-Path -LiteralPath $dest -PathType Container } else { $false }
            $destHash = $null
            if ($destIsDir) {
                $destHash = Get-SkillHash -SkillPath $dest
            }

            $isManaged = $skill.Name -in $managed
            if (-not $destExists) {
                $action = 'add'
            }
            elseif ($isManaged) {
                $action = if ($destIsDir -and $destHash -eq $skill.Hash) { 'unchanged' } else { 'update' }
            }
            elseif ($destIsDir -and $destHash -eq $skill.Hash) {
                # 内容一致但不在清单里：接管为受管技能，不覆盖用户可能存在的其他文件。
                $action = 'adopt'
            }
            elseif ($Force) {
                $action = 'force-update'
            }
            else {
                $action = 'conflict'
            }

            $actions += [pscustomobject]@{
                Skill = $skill.Name
                Action = $action
                Source = $skill.Path
                Dest = $dest
                SourceHash = $skill.Hash
                DestHash = $destHash
            }
        }

        $stale = @($managed | Where-Object { $_ -notin $sourceSkills.Name })
        [pscustomobject]@{
            Target = $target
            Exists = $targetExists
            Manifest = $manifest
            Managed = $managed
            Actions = $actions
            Stale = $stale
        }
    }
)

if ($Check) {
    $failedTargets = 0
    foreach ($plan in $plans) {
        $issues = @()
        foreach ($action in $plan.Actions) {
            switch ($action.Action) {
                'add' { $issues += "缺少技能：$($action.Skill)" }
                'update' { $issues += "技能内容不一致：$($action.Skill)" }
                'force-update' { $issues += "技能内容不一致：$($action.Skill)" }
                'conflict' { $issues += "同名冲突且非本脚本管理：$($action.Skill)" }
            }
        }
        if ($plan.Stale.Count -gt 0) {
            $issues += "存在已失效的受管技能：$($plan.Stale -join ', ')"
        }

        if ($issues.Count -eq 0) {
            Write-Host "OK   [$($plan.Target.Id)] $($plan.Target.ResolvedPath)" -ForegroundColor Green
        }
        else {
            $failedTargets++
            Write-Host "FAIL [$($plan.Target.Id)] $($plan.Target.ResolvedPath)" -ForegroundColor Red
            foreach ($issue in $issues) {
                Write-Host "     - $issue" -ForegroundColor Yellow
            }
        }
    }

    if ($failedTargets -gt 0) {
        Write-Host "检查失败：$failedTargets 个目标需要同步。" -ForegroundColor Red
        exit 1
    }
    Write-Host '全部目标与 skills/ 一致。' -ForegroundColor Green
    exit 0
}

Write-Host ''
Write-Host "技能源：$skillsRoot" -ForegroundColor Cyan
Write-Host "技能：$((@($sourceSkills | ForEach-Object { $_.Name })) -join ', ')"

foreach ($plan in $plans) {
    $target = $plan.Target
    $existsText = if ($plan.Exists) { '已存在' } else { '不存在，将创建' }
    Write-Host "- [$($target.Id)] $($target.Label) ($($target.Scope)) -> $($target.ResolvedPath) [$existsText]"

    $unchanged = @($plan.Actions | Where-Object { $_.Action -eq 'unchanged' })
    if ($unchanged.Count -eq $plan.Actions.Count -and $plan.Stale.Count -eq 0) {
        Write-Host '    全部已一致。' -ForegroundColor DarkGray
        continue
    }

    foreach ($action in $plan.Actions) {
        if ($action.Action -eq 'unchanged') { continue }
        $color = switch ($action.Action) {
            'conflict' { 'Red' }
            'force-update' { 'Yellow' }
            'adopt' { 'DarkGray' }
            default { 'Gray' }
        }
        Write-Host "    [$(Get-ActionLabel $action.Action)] $($action.Skill)" -ForegroundColor $color
    }
    if ($plan.Stale.Count -gt 0) {
        $staleNote = if ($Prune) { '将清理' } else { '可用 -Prune 清理' }
        Write-Host "    失效受管技能（$staleNote）：$($plan.Stale -join ', ')" -ForegroundColor Yellow
    }
}

if ($DryRun) {
    Write-Host ''
    Write-Host '这是预演（DryRun），没有写入任何文件。' -ForegroundColor Cyan
    exit 0
}

if (-not $Yes) {
    if ([Console]::IsInputRedirected) {
        throw '当前是非交互环境：请加 -Yes 明确同意同步，或先运行 -DryRun 查看计划。'
    }
    $answer = (Read-Host '确认执行同步？[y/N]').Trim()
    if ($answer -notmatch '^(y|yes|是)$') {
        Write-Host '已取消，未做任何修改。'
        exit 0
    }
}

$failureCount = 0
foreach ($plan in $plans) {
    $target = $plan.Target
    if (-not (Test-Path -LiteralPath $target.ResolvedPath -PathType Container)) {
        [void](New-Item -ItemType Directory -Path $target.ResolvedPath -Force)
    }

    $manifestSkills = [ordered]@{}
    if ($null -ne $plan.Manifest -and $null -ne $plan.Manifest.skills) {
        foreach ($property in $plan.Manifest.skills.PSObject.Properties) {
            $manifestSkills[$property.Name] = $property.Value
        }
    }

    $targetChanged = $false
    foreach ($action in $plan.Actions) {
        switch ($action.Action) {
            'add' {
                Copy-Item -LiteralPath $action.Source -Destination $action.Dest -Recurse -Force
                $manifestSkills[$action.Skill] = $action.SourceHash
                $targetChanged = $true
            }
            'update' {
                Remove-Item -LiteralPath $action.Dest -Recurse -Force
                Copy-Item -LiteralPath $action.Source -Destination $action.Dest -Recurse -Force
                $manifestSkills[$action.Skill] = $action.SourceHash
                $targetChanged = $true
            }
            'force-update' {
                if (Test-Path -LiteralPath $action.Dest) {
                    Remove-Item -LiteralPath $action.Dest -Recurse -Force
                }
                Copy-Item -LiteralPath $action.Source -Destination $action.Dest -Recurse -Force
                $manifestSkills[$action.Skill] = $action.SourceHash
                $targetChanged = $true
            }
            'adopt' {
                $manifestSkills[$action.Skill] = $action.SourceHash
                $targetChanged = $true
            }
            'conflict' {
                $failureCount++
                Write-Host "    [冲突] $($action.Skill)：目标已存在且不由本脚本管理，已跳过（可用 -Force 覆盖）" -ForegroundColor Red
            }
        }
    }

    foreach ($staleName in $plan.Stale) {
        if ($Prune) {
            $stalePath = Join-Path $target.ResolvedPath $staleName
            if (Test-Path -LiteralPath $stalePath) {
                Remove-Item -LiteralPath $stalePath -Recurse -Force
            }
            $manifestSkills.Remove($staleName)
            $targetChanged = $true
        }
        else {
            Write-Host "    [失效] $staleName 仍保留（可用 -Prune 清理）" -ForegroundColor Yellow
        }
    }

    $manifestRequired = ($null -eq $plan.Manifest) -and ($manifestSkills.Count -gt 0)
    if ($targetChanged -or $manifestRequired) {
        $newManifest = [ordered]@{
            formatVersion = 1
            source = 'skills'
            updatedAt = (Get-Date).ToString('o')
            skills = $manifestSkills
        }
        $json = $newManifest | ConvertTo-Json -Depth 5
        Set-Content -LiteralPath (Join-Path $target.ResolvedPath $manifestFileName) -Value $json -Encoding utf8
    }
}

if ($failureCount -gt 0) {
    Write-Host "同步结束，但有 $failureCount 个冲突被跳过。" -ForegroundColor Yellow
    exit 1
}
Write-Host '同步完成。' -ForegroundColor Green
