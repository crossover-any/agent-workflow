# 个人开发工作流：grill-me + OpenSpec

当前阶段只引入两层：**需求拷问（grill-me / grilling）** 和 **规格与变更（OpenSpec）**。Trellis、控制器脚本、可视化看板暂时不引入，先靠人工门禁把流程跑顺。

## 本仓库包含

| 路径 | 内容 |
|---|---|
| `skills/` | 工作流自有技能的唯一源：`grill-me`、`grilling` |
| `scripts/` | `sync-skills.ps1`（同步/检查）与 `skill-targets.json`（目标目录表） |
| `openspec/` | `config.yaml`、`specs/`（基线）、`changes/`（进行中的变更与归档） |
| `.agents/skills/`、`.claude/skills/`、`.zcode/skills/` | OpenSpec CLI 管理的 `openspec-*` 技能；`skills/` 的同步副本不入 Git |
| `workflow/roles/` | `product.md`、`test.md`、`dev.md` 三个角色提示词 |
| `workflow/templates/` | `tests.md`、`dev-notes.md` 模板 |
| `AGENT.md`、`rules/` | 开发角色的 Java 规范层（本仓库包含；原文 `docs/` 不在本仓库） |

OpenSpec 技能：`openspec`（路由）、`openspec-explore`、`openspec-propose`、`openspec-apply-change`、`openspec-update-change`、`openspec-sync-specs`、`openspec-archive-change`。版本：OpenSpec 2.4.1。它们由 OpenSpec CLI 管理，不放进 `skills/`。`skills/` 只放工作流自有技能。

## 前置：CLI

OpenSpec 技能依赖命令行 `openspec` 在 PATH 上。先检查：

```powershell
openspec --version
```

若提示找不到 `openspec`，按下面方式安装（换机器时也需要）：

```powershell
# 官方独立安装（Windows）
irm https://openspec.dev/cli/install.ps1 | iex

# 或 npm（需要 Node.js >= 22.20.0）
npm install -g @fission-ai/openspec@latest
```

升级 CLI 后用 `openspec update` 刷新 OpenSpec 自带技能；`skills/` 里的自有技能由下面的同步脚本管理。

## 技能：一个源目录，按目标同步

工作流自有技能只放在 `skills/`：目前是 `grill-me`（触发入口）和 `grilling`（实际拷问指令）。OpenSpec 自带的 `openspec-*` 技能仍由 OpenSpec CLI 安装和更新，不要放进 `skills/`，也不要手动修改工具目录里的这些文件。

`scripts/skill-targets.json` 是目标目录表，当前内置：

| id | 范围 | 路径 |
|---|---|---|
| `agents-project` | 项目 | `.agents/skills`（DSH、Codex、Cursor、Gemini CLI 等通用目录） |
| `claude-project` | 项目 | `.claude/skills` |
| `zcode-project` | 项目 | `.zcode/skills` |
| `agents-user` | 用户 | `~/.agents/skills` |
| `claude-user` | 用户 | `~/.claude/skills` |
| `zcode-user` | 用户 | `~/.zcode/skills` |

常用命令（需要 PowerShell 7，即 `pwsh`）：

```powershell
# 先看计划，不写任何文件
pwsh scripts/sync-skills.ps1 -DryRun

# 同步项目级目标（默认三个；交互确认后写入）
pwsh scripts/sync-skills.ps1

# 只同步指定目标
pwsh scripts/sync-skills.ps1 -Targets claude-project,zcode-project

# 用户级目录必须显式选择，会影响这台机器上的所有项目
pwsh scripts/sync-skills.ps1 -Scope user

# 检查副本是否与 skills/ 一致；不一致时退出码为 1
pwsh scripts/sync-skills.ps1 -Check -Scope project

# 清理已从 skills/ 删除的受管技能
pwsh scripts/sync-skills.ps1 -Prune
```

行为约定：

- 默认只处理项目级目标；用户级目标必须通过 `-Scope user`、`-Scope all` 或 `-Targets` 显式选择。
- 交互执行时会先打印目标与动作，再询问 `[y/N]`；`-Yes` 用于自动化，建议先看 `-DryRun`。
- 每个目标目录里的 `.agent-workflow-managed.json` 记录本脚本管理的技能。目标目录里已有的同名但未受管技能不会被覆盖；内容相同则只接管清单，不同则报告冲突（可用 `-Force` 覆盖）。
- `-Prune` 只删除清单中记录、且已从 `skills/` 删除的技能；不碰其他技能。
- 当前只做复制，不做符号链接/软连接；改动 `skills/` 后重新运行同步即可，`-Check` 可发现副本漂移。
- `skills/` 是唯一需要修改的地方；工具目录里的同步副本不入 Git。`.gitignore` 只让 OpenSpec CLI 管理的 `openspec-*` 技能保持跟踪。
- 新增自有技能：放到 `skills/<name>/SKILL.md` 后运行同步脚本即可；要支持新的工具目录，只需在 `skill-targets.json` 增加一行。

项目初始化时可以让 AI 助手先展示计划、确认后再写入：

```text
按 workflow/README.md 初始化本项目的技能：
1. 运行 pwsh scripts/sync-skills.ps1 -DryRun，展示目标目录和将写入的技能；
2. 等我确认后，再运行 pwsh scripts/sync-skills.ps1 -Yes（默认只同步项目级；-Yes 表示已获得我的确认）；
3. 不要自行选择用户级目录，不要覆盖冲突项或非本脚本管理的技能。
```

## 角色分工

| 角色 | 职责 | 主要产物 | 禁止 |
|---|---|---|---|
| 产品整理 Agent | 用 grill-me 澄清需求，再用 OpenSpec 固化行为契约 | `proposal.md`、`specs/**`（design/tasks 为草案） | 写实现代码；编造需求；写测试 |
| 测试设计 Agent | 只依据 proposal/specs 设计独立测试 | `tests.md`、验收测试代码 | 看实现源码；改 specs/业务代码 |
| 开发 Agent | 按 tasks 实现，遵守 `AGENT.md` | 代码、单元测试、`impl-notes.md` | 改 specs、`tests.md`、验收测试 |

角色提示词分别在 `workflow/roles/product.md`、`test.md`、`dev.md`。**每个角色开一个新会话**，只带角色提示词、change-id 和必要的制品路径；不要把上一个角色的完整聊天记录带过去，需要背景就重读 change 目录。

## 主流程

```text
原始产品资料
  → 产品整理 Agent（grilling 澄清 + 可选 openspec-explore + openspec-propose）
      openspec/changes/<id>/ proposal.md specs/ design.md(草案) tasks.md(草案)
  → 人工门禁 A：用户确认 proposal 与 specs
  → 测试设计 Agent（新会话）
      openspec/changes/<id>/ tests.md + 验收测试
  → 人工门禁 B：用例评审
  → 开发 Agent（新会话，openspec-apply-change）
      代码 + 单元测试 + impl-notes.md；运行测试
  → 人工门禁 C：测试通过、未越权修改
  → openspec-archive-change（归档并更新 openspec/specs/）
```

每次阶段切换开新会话。OpenSpec 的 apply 也建议在干净上下文里执行。

### 门禁标准

- **A 产品确认**：proposal 的非目标、假设、影响写清；没有未决的“待确认”；每个 Scenario 都能验收；spec 里没有实现细节。
- **B 测试评审**：每个 Requirement/Scenario 至少一条 TC；不可测或有歧义的已退回；用例只依据 specs，不依据实现。
- **C 合并前**：项目测试通过；`tests.md` 的验收用例通过；开发没有修改 `specs/`、`tests.md` 或验收测试；规则偏离有书面理由。
- **D 归档前**：C 全部满足且人工确认验收；先 `openspec validate <change-id>`，再归档。

`tests.md` 和 `impl-notes.md` 是附加在 change 目录里的工作制品，不是 OpenSpec 内置产物；归档时随 change 一起保留。不要在 change 外另建 `prd.md`，避免双事实源。

## 启动提示词（直接复制）

产品整理（新会话）：

```text
读取 workflow/roles/product.md，按该角色执行。
需求：<一句话描述>
原始资料：<路径或粘贴内容>
先运行 openspec list --specs，然后用 grilling 与我逐轮确认决策，再执行 openspec-propose。
不要写实现代码。
```

测试设计（新会话）：

```text
读取 workflow/roles/test.md，按该角色执行。
change：<change-id>
只依据 openspec/changes/<change-id>/proposal.md 与 specs/ 填写 tests.md；
不要读取 src/ 实现源码。有歧义或不可测的条目退回给我。
```

开发（新会话）：

```text
读取 workflow/roles/dev.md，按该角色执行。
change：<change-id>
先读 AGENT.md，按任务加载相关分册；用 openspec-apply-change 实现。
不得修改 specs/、tests.md 或验收测试；完成后写 impl-notes.md 并报告测试结果。
```

## 技能怎么触发

- Claude Code、ZCode 通常用 `/openspec-propose`、`/openspec-explore`、`/openspec-apply-change`、`/openspec-archive-change` 这类名称。
- DSH 里直接说“使用 openspec-propose 技能”或让 Agent 自动选择；具体是否暴露为斜杠命令取决于工具。
- `grill-me` 是用户显式调用的薄封装，实际内容是 `grilling` 技能。若当前工具只显示 `grilling`（例如本仓库的 DSH 会话），直接说“用 grilling 拷问我”即可。
- 技能没出现时：先确认 OpenSpec 技能已由 `openspec init` / `openspec update` 安装、自有技能已运行 `pwsh scripts/sync-skills.ps1`（可用 `-Check` 检查）；然后重启工具/新开会话。DSH 取最近的 `.git` 祖先，非 Git 目录取当前目录。

## 第一轮试点

选 1～2 天工作量的真实小需求，完整走一遍三角色，记录：

- 产品 Agent 提出的问题里，有多少是真正未决的决策；
- Scenario → TC 的覆盖率、不可测项数量；
- 开发返工轮次；
- 有没有出现“改测试/改规格来通过”的冲动；
- 合并后发现的遗漏（逃逸缺陷）。

连续跑 3 个需求再决定是否引入 Trellis、控制器或自动化门禁。小改动（一行修复、文案调整）仍可走单 Agent 快速通道，不必强制走全套。

## 用到真实 Java 项目

在 Java 业务项目中：

1. 若项目还没有 OpenSpec：在项目根目录运行 `openspec init --tools dsh,claude,zcode --language Chinese --scope project`（生成 `openspec/` 与 OpenSpec 技能）。
2. 把本仓库的 `workflow/`、`skills/`、`scripts/`、`AGENT.md`、`rules/` 复制过去；把本仓库 `openspec/config.yaml` 的 context 与 rules 合并进项目的 OpenSpec 配置（已有 `openspec/` 时不要覆盖现有的 specs 与 changes）。
3. 把本仓库 `.gitignore` 中关于 `.agents/skills/`、`.claude/skills/`、`.zcode/skills/` 的规则合并进项目，避免把同步副本提交入库。
4. 运行 `pwsh scripts/sync-skills.ps1 -DryRun` 查看计划，确认后运行 `pwsh scripts/sync-skills.ps1`；用户级目录按需用 `-Scope user`。
5. 从产品整理角色开始走主流程。

## 当前限制（有意保留）

- 角色隔离目前只靠角色提示词与人工门禁，没有工具权限或目录的强制隔离；“测试不看实现”“开发不改测试”需要你在评审时核对。
- 没有状态机、控制器脚本和自动审批；所有门禁由人工执行。`openspec validate` 只检查结构，不检查内容质量。
- OpenSpec 的 propose 会一并生成 design/tasks；在产品阶段它们只是草案，应由开发/用户确认后再 apply。
- OpenSpec 的规格与变更历史依赖 Git，建议按阶段提交。
- 技能同步目前只做复制；没有文件监视或自动同步，修改 `skills/` 后需要重新运行脚本。

## 其他约定

- `openspec/config.yaml` 里已写入三角色与门禁规则，内容保持简短；修改它会影响所有后续 OpenSpec 产物。
- 第三方组件与许可证见 `workflow/THIRD_PARTY_NOTICES.md`。
