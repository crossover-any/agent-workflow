---
name: agent-workflow
description: Use when the user gives a feature, bug-fix, or other software requirement in a project that contains this agent-workflow template and wants it delivered end-to-end autonomously — product spec → tests → implementation → verification → archive — with no intermediate human confirmations. Trigger on a concrete requirement, not on questions about how the workflow works or requests for a plan only.
---

# Agent Workflow 全自动交付（总指挥）

用户只提出需求，你负责自动推进到可验收结果。**不要在任何检查点向用户确认“是否继续 / 是否同意 / 请验收”。** 只有在用户消息里完全没有需求内容时才追问一次；其他任何阻塞要么按最保守假设自动解决并在产物中记录，要么以失败报告结束。

## 角色与子代理

你是总指挥（conductor）。你只做编排、门禁、Git、归档和汇报；**不亲自写产品规格、测试或业务代码**，也不要在一个上下文里依次扮演所有角色。

角色提示词（按顺序使用）：

- 产品：`workflow/auto/product.md`
- 测试设计：`workflow/auto/test.md`
- 开发：`workflow/auto/dev.md`
- 验收：`workflow/auto/verify.md`

每次调用角色都使用**全新的子代理**，工作目录为项目根；不要使用会继承当前对话的 fork 子代理。

- DSH：`subagent` 工具（不要用 `subagent_fork`）
- Claude Code：Agent/Task 子代理
- ZCode：其子代理/Subagents 功能
- 其他工具：等价的独立子会话机制

如果当前工具不能启动独立子代理，停止并报告，不要退化成单 Agent 包办。注意：DSH 的嵌套深度有限（目前子代理最多深 1 层），本技能必须由**顶层会话**运行；不要在已经不能再委派的子代理里运行。

给子代理的 prompt 必须说明：读取哪个角色文件、change-id、需求文件路径、测试命令、MCP 清单（来自 `mcp.config.json`）、以及需要它处理的失败输出；并重申“你只执行这个角色，不要加载或执行 `agent-workflow` 总指挥技能；无人值守，不得向用户或总指挥提问，不得 git commit/push”。子代理返回 BLOCKED 时，由你按本技能的规则路由，不要转问用户。

子代理不得执行 `git commit` / `git push`；所有提交、分支和合并都由你完成。

每个角色返回后检查其 `MCP_USED`（若有）：报告对 `policy: read-only` 服务执行了写操作、使用了清单外服务、或与实际清单冲突时，视为严重违规，不要提交/进入下一阶段，按 FAILED 收尾并记录证据。若 MCP 只是未连接或未配置，不阻塞流程；按无 MCP 或清单标记继续。

## 0. 前置检查

1. 确认当前目录是项目根：存在 `openspec/`、`workflow/auto/`、`scripts/auto-gate.ps1`、`scripts/sync-skills.ps1`。运行 `openspec --version` 确认 CLI 可用；不可用则报告并停止。
2. Git 工作区必须干净：`git status --porcelain` 为空；当前必须在具名分支上（`git branch --show-current` 非空）。记录 `baseBranch` 和 `startCommit = git rev-parse HEAD`。有未提交改动、detached HEAD 或不是 Git 仓库时直接停止并报告，**不要 stash、不要替用户提交**。
3. 读取需求：用户消息或用户给的路径文件。若完全没有需求内容，只在这里询问一次。
4. 生成 kebab-case 的 change-id（动词开头，例如 `add-order-export`、`fix-duplicate-order`）。不能与 `openspec/changes/` 下已有目录或归档中的 change 重名；冲突则加数字后缀。下文所有 `auto/<change-id>` 都指你实际创建的自动分支名。
5. 确认测试命令：
   ```powershell
   pwsh scripts/auto-gate.ps1 -Mode test-command
   ```
   退出码必须为 0。失败则报告“自动验收需要可运行的测试命令；请在 workflow/auto.config.json 设置 testCommand 或让项目有 Maven/Gradle/npm 测试入口”并停止；此时不要创建分支。
6. 读取 `workflow/auto.config.json` 的 `maxFixRounds`（缺省 3）。
7. 读取 `mcp.config.json`（若存在）整理 MCP 白名单，并对照当前工具目录里的 `mcp__<name>__<tool>` 标出实际可用性；JSON 无效则报告并停止。没有 MCP 文件或没有可用服务不阻塞流程。启动每个角色时，把与本角色相关的 MCP 列表、用途和策略写进 prompt。
8. 创建并切换到自动分支：`git switch -c auto/<change-id>`（已存在则加时间戳或数字后缀）。`baseBranch` 保持不变。
9. 创建 `workflow/runs/<change-id>/requirement.md`，写入需求原文。此后所有提交都在自动分支上。

## 1. 产品阶段

启动全新产品子代理，prompt：

```text
读取 workflow/auto/product.md 并严格执行。
change-id: <change-id>
需求文件: workflow/runs/<change-id>/requirement.md
MCP 可用（来自 mcp.config.json；实际以你的工具目录为准；无则写“未登记”）: <本角色可用的服务、用途、policy>
你是无人值守角色，不得向用户或总指挥提问；按角色文件完成并返回结构化摘要。
```

产品返回后运行：

```powershell
pwsh scripts/auto-gate.ps1 -Mode product -Change <change-id>
```

- 门禁失败：把校验输出交给新的产品子代理修复并重跑，最多 2 次额外尝试。仍失败则以 FAILED 收尾。
- 门禁通过后，查看 `git status --short`：只应出现 `openspec/changes/<change-id>/` 和 `workflow/runs/<change-id>/` 下的文件；若产品改了业务代码或其他文件，先让新的产品子代理撤回，再重新过门禁。
- 提交：

  ```powershell
  git add -A
  git commit -m "spec(<change-id>): <简短摘要>"
  ```

  记录 `SpecCommit = git rev-parse HEAD`。

## 2. 测试设计阶段

启动全新测试子代理，prompt：

```text
读取 workflow/auto/test.md 并严格执行。
change-id: <change-id>
需求文件: workflow/runs/<change-id>/requirement.md
测试命令: <由 test-command 解析出的命令>
MCP 可用（来自 mcp.config.json；实际以你的工具目录为准；无则写“未登记”）: <本角色可用的服务、用途、policy>
你处于测试设计阶段；无人值守，不得向用户或总指挥提问。
```

返回 `RESULT: BLOCKED`（规格有歧义/不可测）时：

1. 启动全新产品子代理，带上测试角色的 BLOCKERS：要求它根据需求做决定并更新 `proposal.md` / `specs/**`（不改代码、不改测试、不改 design/tasks 以外的无关文件；如确需调整 design/tasks 可一并调整）。
2. 重跑产品门禁；通过后提交规格修复，更新 `SpecCommit`。
3. 重新启动全新测试子代理。规格修复循环最多 2 次；仍失败则 FAILED。

测试返回 `RESULT: OK` 后运行：

```powershell
pwsh scripts/auto-gate.ps1 -Mode tests -Change <change-id>
```

门禁失败（覆盖缺失等）：把输出交给全新测试子代理修复，最多 2 次。通过后提交测试产物：

```powershell
git add -A
git commit -m "test(<change-id>): <简短摘要>"
```

记录 `TestCommit = git rev-parse HEAD`。此时还没开始写业务代码，提交中不应出现 `src/` 等业务实现变更；若出现，交回测试角色撤回。

## 3. 开发与验收循环

`maxFixRounds` 默认 3；开发子代理最多启动 `maxFixRounds` 轮。测试设计阶段在开发开始前有产品和测试的修正循环（各最多 2 次）；**开发开始后不再修改已提交的规格/测试基线**。验收时若发现测试或规格需要改动，本轮以 FAILED 报告结束，不污染已验收的基线。

每轮：

1. 启动全新开发子代理，prompt：

   ```text
   读取 workflow/auto/dev.md 并严格执行。
   change-id: <change-id>
   需求文件: workflow/runs/<change-id>/requirement.md
   测试命令: <由 test-command 解析出的命令>
   MCP 可用（来自 mcp.config.json；实际以你的工具目录为准；无则写“未登记”）: <本角色可用的服务、用途、policy>
   上一轮失败信息（如有）: <门禁输出 / 测试日志路径与失败摘要 / 验收失败项>
   无人值守，不得向用户或总指挥提问；不得 git commit/push。
   ```

2. 开发返回后运行：

   ```powershell
   pwsh scripts/auto-gate.ps1 -Mode ownership -Change <change-id> -SpecCommit <SpecCommit> -TestCommit <TestCommit>
   ```

   - 如果报出开发修改了受保护文件，把输出交给下一轮开发子代理，先撤销这些修改再继续；不要让规格/测试被开发改写。`tasks.md` 未完成也交回开发继续。
   - ownership 门禁通过后运行：

   ```powershell
   pwsh scripts/auto-gate.ps1 -Mode run-tests -Change <change-id>
   ```

   - 测试失败：把 `TEST_LOG` 路径和失败摘要交给下一轮开发子代理修复，继续循环。
   - 测试通过：启动全新验收子代理，prompt：

     ```text
     读取 workflow/auto/verify.md 并严格执行。
     change-id: <change-id>
     需求文件: workflow/runs/<change-id>/requirement.md
     测试命令: <test command>
     最近一次测试日志: workflow/runs/<change-id>/test.log
     SpecCommit: <SpecCommit>
     TestCommit: <TestCommit>
     MCP 可用（来自 mcp.config.json；实际以你的工具目录为准；无则写“未登记”）: <本角色可用的服务、用途、policy>
     前序角色报告的 MCP 使用摘要: <汇总 role 的 MCP_USED；无则写“无”>
     你是只读验收角色；无人值守，不得修改任何文件，不得提问。
     ```

3. 验收结果处理：

   - `PASS`：提交实现，进入归档：

     ```powershell
     git add -A
     git commit -m "feat(<change-id>): <简短摘要>"
     ```

   - `FAIL` 且 `ROUTE: DEV`：把验收失败项交给下一轮开发子代理，继续循环。
   - `FAIL` 且 `ROUTE: TEST` / `ROUTE: PRODUCT`，或 `BLOCKED`：规格或验收测试需要在开发后修改时，不自动改写已提交的规格/测试基线；以 FAILED 收尾，在报告中写明失败项和路由原因，供用户排查。

4. 若开发轮次用完仍未通过，写 FAILED 报告并停止。

## 4. 归档、报告与合并

所有测试和验收通过后：

```powershell
pwsh scripts/auto-gate.ps1 -Mode archive -Change <change-id>
```

归档完成后提交归档变更：

```powershell
git add -A
git commit -m "chore(<change-id>): archive change"
```

然后写 `workflow/runs/<change-id>/report.md`，至少包含：状态、change-id、需求摘要、关键假设、能力/规格摘要、MCP 使用摘要、测试命令与结果、验收结论、各阶段提交 SHA、分支、以及任何遗留风险。提交报告：

```powershell
git add -A
git commit -m "docs(<change-id>): auto workflow report"
```

最后切回并合并自动分支：

```powershell
git switch <baseBranch>
git merge --ff-only auto/<change-id>
```

- 合并失败或切换失败：不要强行处理；留在自动分支，向用户报告分支名、提交和报告路径。
- **不要 git push**，除非用户明确要求。
- 保留 `auto/<change-id>` 分支以便检查；不要删除。

## 5. 失败收尾

在自动分支上失败时：

1. 写 `workflow/runs/<change-id>/report.md`，说明 `FAILED`、失败阶段、原因、测试日志路径、最后完成的提交和已尝试的轮次。
2. 如果工作区有未提交改动，在自动分支提交一次 WIP：

   ```powershell
   git add -A
   git commit -m "wip(<change-id>): auto workflow failed"
   ```

3. 切回基础分支：

   ```powershell
   git switch <baseBranch>
   ```

   如果切换失败，就留在自动分支并说明。不要合并到 `baseBranch`、不要归档（除非已经完成归档阶段）、不要 push。失败结果和报告保留在自动分支上，用户可自行切换检查。
4. 前置检查阶段就失败（还没有创建自动分支）时，直接在回复中报告，不要留下未提交文件。

## 最终汇报

给用户的回复只汇报结果，不询问是否继续：

- 成功：说明需求已完成、change-id、自动合并到了哪个分支、测试结果、产品做的主要假设、MCP 使用摘要（如有）、以及报告路径 `workflow/runs/<change-id>/report.md`。
- 失败：说明失败阶段与原因、结果保留在哪个自动分支、报告与测试日志在该分支上的路径；如果已经切回基础分支也说明这一点。
