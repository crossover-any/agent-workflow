# 个人开发工作流：grill-me + OpenSpec

当前阶段只引入两层：**需求拷问（grill-me / grilling）** 和 **规格与变更（OpenSpec）**。Trellis、控制器脚本、可视化看板暂时不引入，先靠人工门禁把流程跑顺。

## 本仓库包含

| 路径 | 内容 |
|---|---|
| `openspec/` | `config.yaml`、`specs/`（基线）、`changes/`（进行中的变更与归档） |
| `.agents/skills/` | OpenSpec 7 个技能 + `grill-me`、`grilling`；DSH 与 ZCode 读取 |
| `.claude/skills/`、`.zcode/skills/` | 同上（Windows 下为副本） |
| `workflow/roles/` | `product.md`、`test.md`、`dev.md` 三个角色提示词 |
| `workflow/templates/` | `tests.md`、`dev-notes.md` 模板 |
| `AGENT.md`、`rules/` | 开发角色的 Java 规范层（本仓库包含；原文 `docs/` 不在本仓库） |

OpenSpec 技能：`openspec`（路由）、`openspec-explore`、`openspec-propose`、`openspec-apply-change`、`openspec-update-change`、`openspec-sync-specs`、`openspec-archive-change`。版本：OpenSpec 2.4.1。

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

升级 CLI 后用 `openspec update` 刷新技能。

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
- 技能没出现时：重启工具/新开会话；仍不行则检查 `.agents/skills/` 是否在当前项目根目录（DSH 取最近的 `.git` 祖先，非 Git 目录取当前目录）。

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

1. 在项目根目录运行 `openspec init --tools dsh,claude,zcode --language Chinese --scope project`（技能随仓库提交）或省略 `--scope project` 使用全局技能；
2. 把本仓库的 `workflow/`、`.agents/skills/grill-me`、`.agents/skills/grilling` 复制过去（Claude Code / ZCode 还需复制到各自 skills 目录）；也可以直接采用本仓库的 `openspec/config.yaml` 规则；
3. 把本仓库的 `AGENT.md` 与 `rules/` 放进项目（或确保 Agent 能读到）；
4. 从产品整理角色开始走主流程。

## 当前限制（有意保留）

- 角色隔离目前只靠角色提示词与人工门禁，没有工具权限或目录的强制隔离；“测试不看实现”“开发不改测试”需要你在评审时核对。
- 没有状态机、控制器脚本和自动审批；所有门禁由人工执行。`openspec validate` 只检查结构，不检查内容质量。
- OpenSpec 的 propose 会一并生成 design/tasks；在产品阶段它们只是草案，应由开发/用户确认后再 apply。
- OpenSpec 的规格与变更历史依赖 Git，建议按阶段提交。

## 其他约定

- `openspec/config.yaml` 里已写入三角色与门禁规则，内容保持简短；修改它会影响所有后续 OpenSpec 产物。
- 第三方组件与许可证见 `workflow/THIRD_PARTY_NOTICES.md`。
