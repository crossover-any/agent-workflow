---
name: agent-workflow
description: "Use when the user gives a feature, bug-fix, or other software requirement in a project that has this agent-workflow template and wants it delivered end-to-end automatically. This DSH skill is a THIN bridge only: it forwards the raw requirement to the Agent Orcha workflow (which owns all control flow, gates, and the four role agents) and relays the result. Do not run the old local conductor, gates, or roles from DSH."
---

# Agent Workflow：DSH 薄入口

**控制、门禁、四个角色 Agent 都在 Agent Orcha 工作流里。** DSH 会话只做两件事：把需求原文交给 Orcha，然后把 Orcha 控制 Agent 的最终结果原样汇报给用户。

如果项目还没有 Agent Orcha 运行时或 `.env`，桥接命令会给出明确错误；照错误提示处理，不要退回旧的本地总指挥流程，也不要自己在 DSH 里写规格、测试或业务代码。

## 用户只提出需求时

1. **不要**调用旧的本地总指挥逻辑、`auto-gate` 门禁、角色提示词或其它 agent 来执行这个需求；不要调用 `git commit` / `git switch` / `openspec archive`。
2. 在项目根目录把用户需求**原文**写入一个仓库外的临时文件（**不要写进项目目录**，否则会弄脏 Orcha 启动时的 Git 工作区）。例如：

   ```powershell
   $req = Join-Path $env:TEMP ("orcha-requirement-" + [guid]::NewGuid().ToString("N") + ".md")
   Set-Content -LiteralPath $req -Value @'
   <在这里粘贴用户需求原文，不要改写>
   '@ -Encoding utf8
   pwsh -NoProfile -File scripts/orcha-run.ps1 -RequirementFile $req
   ```

   如果工具自带文件写入工具，也可以把需求写到 `%TEMP%` 的临时文件，然后把路径传给 `-RequirementFile`。不要用项目内的文件作为临时需求文件。

3. 等待命令结束。该命令会启动或复用本机 Orcha 服务，把需求提交给 `agent-workflow` ReAct 工作流，并等待控制 Agent 完成；复杂需求可能需要数分钟到更久。若你的 shell 工具支持后台执行或超时后转后台，请用后台执行并等待其完成，**不要**因为等待而重复提交同一需求。
4. 把命令的完整输出作为最终答复的主体，原样转达：
   - `自动交付结果：SUCCESS` / `自动交付结果：FAILED`；
   - change-id、分支、测试结果、MCP 使用、报告路径等；
   - 若出现 `ORCHA_BRIDGE_ERROR:`，如实转达错误与提示（通常是 Orcha 未安装、模型 `.env` 未配置、服务未启动或认证失败），不要把桥接错误伪装成代码交付失败，也不要尝试绕过 Orcha 自行完成流程。
5. 不要再向用户确认中间步骤；只有用户没有任何需求内容时才可以询问一次。

## 快速自检（不改变流程控制）

如果你不确定环境是否准备好，可以只运行下面前置自检并转达错误（不要在这里亲自跑门禁来判断交付）：

```powershell
Test-Path scripts/orcha-run.ps1
Test-Path .env
```

正常路径由 `scripts/orcha-run.ps1` 自动检查 Orcha 运行时、模型配置、服务健康、认证与工作流是否存在。

## 为什么这里没有旧的流程步骤

产品 → 测试 → 开发 → 独立验收 → 归档的流程、重试策略、Git 分支与提交、门禁判定、MCP 使用摘要和最终报告，全部由 Orcha 工作流 `workflows/agent-workflow.workflow.yaml` 及其控制 Agent 与 `functions/` 中的 Orcha 函数负责。DSH 只负责把你的需求放到 Orcha 的入口。

Orcha 工作流与相关配置：

- `workflows/agent-workflow.workflow.yaml`：ReAct 控制工作流
- `agents/product.agent.yaml`、`test.agent.yaml`、`dev.agent.yaml`、`verify.agent.yaml`：四个角色 Agent
- `functions/`：Orcha 门禁、Git、文件与状态函数
- `workflow/orcha/controller.md`：控制 Agent 的详细流程（由 Orcha 控制 Agent 读取）
- `mcp.config.json`、`mcp.json`：MCP 白名单与 Orcha 连接配置
