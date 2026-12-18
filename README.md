# agent-workflow

个人 AI 开发工作流套件：**需求拷问 / 自动需求整理 → OpenSpec 规格 → 测试 → 开发 → 独立验收 → 归档**。默认模式由 `agent-workflow` 技能自动推进，用户只需要提出需求、看最后的报告。

## 默认用法：只提出需求

在项目会话里直接描述需求即可。Agent 会加载 [agent-workflow 技能](<skills/agent-workflow/SKILL.md>)，自动完成：

```text
用户需求
  → 产品整理（自动做假设，不向用户提问）
  → 测试设计（tests.md + 可执行验收测试）
  → 开发（按 AGENT.md 实现）
  → 独立验收（fresh 验收 Agent + auto-gate 门禁）
  → 归档（openspec-archive）
  → 自动分支合并回原分支（验收通过后）
```

全程**不需要人工确认或验收**。自动流程的门禁由 `scripts/auto-gate.ps1` 和独立验收 Agent 执行；如果模型没有自动选中技能，可以明确说：

```text
用 agent-workflow 自动处理：<你的需求>
```

前置条件（每个项目准备一次）：

- 技能已同步：`pwsh scripts/sync-skills.ps1`（需要包含 `agent-workflow` 技能）；
- Git 工作区干净，并在一个具名分支上；
- 有可运行的测试命令：在 `workflow/auto.config.json` 设置 `testCommand`，或让项目存在 Maven / Gradle / npm 测试入口；
- MCP 可选：当前会话里有 MCP 工具时，只使用 `mcp.config.json` 登记的服务；没有 MCP 也能运行；
- 运行总指挥的会话必须能启动独立子代理（DSH 的顶层会话可以；不能再委派的子代理会话会按失败报告结束）。

自动流程会在独立分支 `auto/<change-id>` 上工作；验收通过后自动 fast-forward 合并回原分支。失败时会保留自动分支供检查并切回原分支；**不会自动 push**。结果报告在 `workflow/runs/<change-id>/report.md`，测试日志在 `workflow/runs/<change-id>/test.log`。

关于手动逐阶段确认、角色提示词和试点的内容，见 [workflow/README.md](workflow/README.md)。

## MCP

项目允许的 MCP 服务登记在 [mcp.config.json](<mcp.config.json>)。总指挥在启动角色子代理前会读取它，把服务、用途、`policy` 和角色许可写进每个角色 prompt；具体工具以当前工具目录中实际出现的 `mcp__<server>__<tool>` 为准。角色只使用清单内、当前实际存在的服务，默认只读。

当前登记：`alipay_cndg`（MySQL，只读策略）。

`mcp.config.json` 只记录服务用途和工作流策略，不包含连接串或凭据；连接与权限仍由 DSH 等客户端的 MCP 配置控制。新增服务、字段说明和写操作限制见 [workflow/README.md](<workflow/README.md>)。

## 本仓库包含

| 路径 | 内容 |
|---|---|
| `skills/` | 工作流自有技能的唯一源：`grill-me`、`grilling`、`agent-workflow`（自动总指挥） |
| `scripts/` | `sync-skills.ps1`（同步技能）、`skill-targets.json`（目标目录表）、`auto-gate.ps1`（自动门禁） |
| `workflow/auto/` | 自动模式的四个角色提示词：产品、测试、开发、验收 |
| `workflow/auto.config.json` | 自动模式的 `testCommand` 与 `maxFixRounds` |
| `mcp.config.json` | MCP 服务白名单与工作流策略（名称、用途、policy、角色）；不含凭据 |
| `workflow/runs/` | 每次自动运行的需求、测试日志和报告 |
| `workflow/` | 流程说明、手动角色提示词、测试与交付模板 |
| `openspec/` | OpenSpec 配置、规格基线与变更目录 |
| `AGENT.md`、`rules/` | Java 编码规范；开发角色写代码前按 `AGENT.md` 加载相关分册 |
| `.agents/skills/`、`.claude/skills/`、`.zcode/skills/` | OpenSpec CLI 管理的 `openspec-*` 技能；`skills/` 的同步副本由脚本生成、不入 Git |

## 不包含

- 原始专栏资料 `docs/`（原文仍保存在本地“Java开发规范”仓库；`AGENT.md` 中指向 `docs/` 的链接在本仓库不生效）。
- Trellis、外部可视化看板、自动 push/PR/远端合并（暂不引入）。

## 快速开始

1. 安装 OpenSpec CLI（2.4.1 及以上）：

   ```powershell
   irm https://openspec.dev/cli/install.ps1 | iex
   ```

   检查：`openspec --version`
2. 同步工作流技能（需要 PowerShell 7；先预演再执行）：

   ```powershell
   pwsh scripts/sync-skills.ps1 -DryRun
   pwsh scripts/sync-skills.ps1
   ```

   用户级目录需显式使用 `-Scope user`，会影响本机所有项目。
3. 确认自动验收可运行：

   ```powershell
   pwsh scripts/auto-gate.ps1 -Mode test-command
   ```

   退出码为 0 才能使用全自动模式；否则先配置 `workflow/auto.config.json` 的 `testCommand`。
4. 详细流程、手动模式和 Java 项目接入步骤见 [workflow/README.md](workflow/README.md)。

## 约定

- 每个角色使用全新子代理/会话；需求的唯一事实源是 `openspec/changes/<change-id>/` 的 proposal 与 specs。
- 测试只依据 specs；开发不修改 specs、`tests.md` 或验收测试。
- 技能的唯一源是 `skills/`；工具目录里的副本由同步脚本生成，不要手动修改。
- MCP 白名单见 `mcp.config.json`；清单外服务不要调用，不要猜不存在的 `mcp__` 工具；不要提交凭据或敏感查询结果。
- 小改动仍可走单 Agent 快速通道。
- 第三方组件与许可证见 [workflow/THIRD_PARTY_NOTICES.md](workflow/THIRD_PARTY_NOTICES.md)。
