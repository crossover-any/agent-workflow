# agent-workflow

个人 AI 开发工作流套件：**需求拷问 / 产品整理 → OpenSpec 规格 → 测试设计 → 开发 → 独立验收 → 归档**。

现在的工作流由 **Agent Orcha** 控制：控制 Agent、门禁、四个角色 Agent、Git 提交与报告都在 Orcha 工作流里；**DSH 会话只保留为薄入口**，负责把用户需求转发给 Orcha 并转达结果，不再自己编排流程或判定门禁。

## 默认用法：只提出需求

在 DSH 会话里直接描述需求即可。DSH 会加载 [agent-workflow 技能](<skills/agent-workflow/SKILL.md>)，该技能只做桥接：

```text
用户需求
  → DSH 技能（薄桥接，写临时需求文件，运行 scripts/orcha-run.ps1）
  → Agent Orcha 控制 Agent（ReAct，workflows/agent-workflow.workflow.yaml）
      → 产品整理 Agent（写 proposal / specs / design / tasks）
      → product 门禁
      → 测试设计 Agent（写 tests.md + 验收测试）
      → tests 门禁
      → 开发 Agent（按 AGENT.md 实现；ownership + run-tests 门禁）
      → 独立验收 Agent（全新上下文，只读验收）
      → archive 门禁 → 写 report.md
      → fast-forward 合并回原分支；失败则保留 auto/<id> 分支的 WIP
```

全程**不需要人工确认或验收**，用户只需要看最终结果和报告。控制 Agent 的详细流程在 [workflow/orcha/controller.md](<workflow/orcha/controller.md>)；四个角色提示词在 `workflow/auto/`，由 Orcha 各角色 Agent 读取执行。

如果 DSH 没有自动选中技能，可以明确说：

```text
用 agent-workflow 自动处理：<你的需求>
```

也可以绕过 DSH，直接运行桥接脚本（适合脚本化或排查）：

```powershell
pwsh -NoProfile -File scripts/orcha-run.ps1 -Requirement "给导出接口增加时间范围过滤"
# 或先把需求写入仓库外的临时文件：
pwsh -NoProfile -File scripts/orcha-run.ps1 -RequirementFile "$env:TEMP\req.md"
```

## 前置条件（每个项目准备一次）

- **Node.js >= 24**：Agent Orcha 运行时要求（本机可用 DSH 自带的 Node 24，或在环境变量 / `.env` 里设置 `ORCHA_NODE`）。
- **安装 Orcha 运行时**：在项目根运行 `pwsh -NoProfile -File scripts/orcha-setup.ps1`，会安装到 `.orcha/runtime/`（该目录已忽略，不提交）。
- **配置模型**：复制 `.env.example` 为 `.env`，填写 `ORCHA_LLM_PROFILE`（可选，默认 `workflow`；另有 `workflow-anthropic` / `workflow-openrouter` / `workflow-gemini`）以及 `ORCHA_LLM_BASE_URL` / `ORCHA_LLM_API_KEY` / `ORCHA_LLM_MODEL`。`models.yaml` 把 provider 保留为字面量（Orcha 会先校验原始文件），地址/凭据/模型名从环境变量注入；仓库内不包含真实 key，由你提供 provider/key 后再运行。
- **技能已同步**：`pwsh scripts/sync-skills.ps1 -DryRun` 看过计划后执行 `pwsh scripts/sync-skills.ps1`。
- **工作区干净且在具名分支**：Orcha 会自动创建 `auto/<change-id>`，不会替你 stash；失败后保留自动分支并切回原分支。
- **可运行的测试命令**：在 `workflow/auto.config.json` 设置 `testCommand`，或让项目有 Maven / Gradle / npm 测试入口。自检：

  ```powershell
  pwsh scripts/auto-gate.ps1 -Mode test-command
  ```

  （`auto-gate.ps1` 现在是 Orcha 门禁函数调用的确定性检查引擎，不是流程控制者。）
- **MCP 可选**：角色工具里实际连接了 `alipay_cndg` 等 MCP 时按 [MCP 规则](<workflow/README.md#mcp-清单与使用规则>) 使用；未配置连接时工作流仍可运行，只是相关 MCP 工具不可用。

Orcha 的服务地址默认 `http://127.0.0.1:3333`，只监听本机，P2P 默认关闭；桥接脚本会自动启动或复用服务。模型凭据、数据库连接信息和认证密码都在本地 `.env`（已忽略），**不要提交**。

## 结果与失败

- 成功：`auto/<change-id>` 自动 fast-forward 合并回原分支；需求原文、测试日志、报告在 `workflow/runs/<change-id>/`；`tests.md` 与 `impl-notes.md` 随归档的 change 保留。
- 失败：控制 Agent 写 `workflow/runs/<change-id>/report.md` 并提交 WIP，切回原分支，保留 `auto/<change-id>` 分支供检查；**不会 push**。
- 角色分工：产品只写产品产物；测试只依据 specs 写测试；开发按 `AGENT.md` 实现并补单元测试；独立验收只读复跑测试。控制器独占门禁、Git 和重试决策。
- MCP 使用情况会写进角色回复、报告与 `impl-notes.md`；只读服务的写操作、清单外服务和未授权写操作会导致验收失败。

## 本仓库包含

| 路径 | 内容 |
|---|---|
| `agents/` | Orcha 四个角色 Agent：`product`、`test`、`dev`、`verify` |
| `workflows/` | Orcha ReAct 控制工作流 `agent-workflow.workflow.yaml` |
| `functions/` | Orcha 函数：门禁、Git 提交/合并/失败收尾、状态、文件读写、测试运行 |
| `workflow/orcha/` | 控制 Agent 的详细流程 `controller.md` |
| `workflow/auto/` | 四个角色提示词（由 Orcha 角色 Agent 读取，不再由 DSH 总指挥直接执行） |
| `workflow/roles/` | 手动模式角色提示词（调试/高风险变更用） |
| `workflow/auto.config.json` | 测试命令 `testCommand` 与最大开发修复轮次 `maxFixRounds` |
| `workflow/runs/` | 每次运行的需求、测试日志与报告（按 change-id 分目录） |
| `scripts/` | `orcha-setup.ps1`、`orcha-run.ps1`、`orcha-bridge.mjs`、`auto-gate.ps1`、`sync-skills.ps1`、`skill-targets.json` |
| `skills/` | 工作流自有技能唯一源：`grill-me`、`grilling`、`agent-workflow`（DSH 薄桥接） |
| `models.yaml`、`mcp.json`、`.env.example` | Orcha 模型配置模板、MCP 连接模板、本地环境变量示例 |
| `mcp.config.json` | MCP 服务白名单与工作流策略（名称、用途、policy、角色）；不含凭据 |
| `workflow/templates/`、`workflow/` | 测试/开发记录模板、手动模式与详细说明 |
| `openspec/` | OpenSpec 配置、规格基线与变更目录 |
| `AGENT.md`、`rules/` | Java 编码规范；开发角色写代码前按 `AGENT.md` 加载相关分册 |
| `.agents/skills/`、`.claude/skills/`、`.zcode/skills/` | OpenSpec CLI 管理的 `openspec-*` 技能；`skills/` 的同步副本由脚本生成、不入 Git |

更详细的流程、Orcha 配置、MCP 规则、手动模式和 Java 项目接入步骤见 [workflow/README.md](<workflow/README.md>)；Orcha 的第三方许可见 [workflow/THIRD_PARTY_NOTICES.md](<workflow/THIRD_PARTY_NOTICES.md>)。

## 不包含

- 原始专栏资料 `docs/`（原文仍保存在本地“Java开发规范”仓库；`AGENT.md` 中指向 `docs/` 的链接在本仓库不生效）。
- Trellis、外部可视化看板、自动 push/PR/远端合并（暂不引入）。
- Orcha 运行时本体（`agent-orcha`）不放进 Git，由 `scripts/orcha-setup.ps1` 按固定版本安装到 `.orcha/runtime/`。

## 约定

- 每个角色使用全新上下文；需求的唯一事实源是 `openspec/changes/<change-id>/` 的 proposal 与 specs。
- 产品、测试、开发、验收角色都不能自己改流程/门禁结果；控制 Agent 独占 `orcha_gate` / `orcha_commit` / `orcha_finish` / `orcha_fail`。
- 测试只依据 specs；开发不修改 specs、`tests.md` 或验收测试；验收发现规格/测试基线问题会以失败报告结束，不自动改写基线。
- 技能的唯一源是 `skills/`；工具目录里的副本由同步脚本生成，不要手动修改。
- MCP 白名单见 `mcp.config.json`；Orcha 的连接配置见 `mcp.json`（变量在 `.env`）。清单外服务不要调用，不要猜工具名，不要提交凭据或敏感查询结果。
- 小改动仍可走单 Agent 快速通道；需要人工逐步确认时使用 [手动模式](<workflow/README.md#手动模式调试工作流用>)。
