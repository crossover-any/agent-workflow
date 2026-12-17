# agent-workflow

个人 AI 开发工作流套件：**需求拷问（grill-me / grilling）→ OpenSpec 规格 → 产品整理 / 测试设计 / 开发三角色**。目标是用可验证的规格和明确的角色交接，替代单个 Agent 从头包办所有环节。

## 本仓库包含

| 路径 | 内容 |
|---|---|
| `workflow/` | 流程说明、三份角色提示词、测试与交付模板 |
| `openspec/` | OpenSpec 配置、规格基线与变更目录 |
| `AGENT.md`、`rules/` | Java 编码规范；开发角色写代码前按 `AGENT.md` 加载相关分册 |
| `.agents/skills/` | OpenSpec 7 个技能 + grill-me / grilling；DSH 与 ZCode 读取 |
| `.claude/skills/`、`.zcode/skills/` | 同上（Windows 下为副本） |

## 不包含

- 原始专栏资料 `docs/`（原文仍保存在本地“Java开发规范”仓库；`AGENT.md` 中指向 `docs/` 的链接在本仓库不生效）。
- Trellis、控制器脚本、自动化门禁和可视化看板（暂不引入）。

## 快速开始

1. 安装 OpenSpec CLI（2.4.1 及以上）：

   ```powershell
   irm https://openspec.dev/cli/install.ps1 | iex
   ```

   检查：`openspec --version`
2. 详细流程、角色提示词、人工门禁和启动提示词见 [workflow/README.md](workflow/README.md)。
3. 在目标 Java 项目中的落地步骤见 [workflow/README.md](workflow/README.md) 的“用到真实 Java 项目”一节。

## 核心流程

```text
原始资料
  → 产品整理 Agent（grilling 澄清 + openspec-propose）
  → 人工门禁 A：确认 proposal 与 specs
  → 测试设计 Agent（只依据 specs 写 tests.md）
  → 人工门禁 B：用例评审
  → 开发 Agent（openspec-apply-change）
  → 人工门禁 C：测试通过、未越权修改
  → openspec-archive-change
```

## 约定

- 每个角色新开会话；需求的唯一事实源是 `openspec/changes/<change-id>/` 的 proposal 与 specs。
- 测试只依据 specs；开发不修改 specs、`tests.md` 或验收测试。
- 小改动仍可走单 Agent 快速通道。
- 第三方组件与许可证见 [workflow/THIRD_PARTY_NOTICES.md](workflow/THIRD_PARTY_NOTICES.md)。
