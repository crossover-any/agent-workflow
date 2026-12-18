import { promises as fsp } from 'node:fs';
import * as fs from 'node:fs';
import path from 'node:path';
import {
  ROOT,
  git,
  gitStatusEntries,
  runGate,
  uniqueChangeId,
  loadState,
  saveState,
  readJsonFile,
  json,
  errorToText,
} from './shared.mjs';

export default {
  name: 'orcha_start',
  description:
    '开始一次自动交付：检查 Git 工作区、生成/消歧 change-id、创建 auto/<id> 分支、写入需求文件并保存 Orcha 运行状态。成功返回 JSON（含 state、testCommand、maxFixRounds、mcpServers）；失败返回 {ok:false,error,...}。控制器必须在创建分支前调用。',
  parameters: {
    requirement: {
      type: 'string',
      required: true,
      description: '用户需求原文。',
    },
    changeId: {
      type: 'string',
      required: true,
      description: '建议的 change-id（英文 kebab-case，如 add-cli-name-argument）；函数会校验并消歧，实际 id 以返回的 state.changeId 为准。',
    },
  },
  execute: async ({ requirement, changeId }) => {
    try {
      const requirementText = String(requirement ?? '');
      if (!requirementText.trim()) {
        return json({ ok: false, error: 'requirement 不能为空' });
      }

      const inside = await git(['rev-parse', '--is-inside-work-tree']);
      if (inside.exitCode !== 0 || inside.stdout.trim() !== 'true') {
        return json({ ok: false, error: '当前工作区不是 Git 仓库，无法开始自动交付' });
      }

      const branch = (await git(['branch', '--show-current'])).stdout.trim();
      if (!branch) {
        return json({
          ok: false,
          error: '当前处于 detached HEAD；请先切到一个具名分支再重试（不要直接使用自动流程）',
        });
      }

      const status = await gitStatusEntries();
      if (status.length > 0) {
        return json({
          ok: false,
          error: 'Git 工作区不干净；请先提交、stash 或清理这些改动，自动流程不会替你 stash。',
          changes: status.slice(0, 40),
        });
      }

      const testResult = await runGate('test-command', null);
      if (testResult.exitCode !== 0) {
        return json({
          ok: false,
          error:
            '自动验收需要可运行的测试命令。请在 workflow/auto.config.json 设置 testCommand，或让项目有 Maven / Gradle / npm 测试入口。',
          exitCode: testResult.exitCode,
          output: testResult.stdout.trim(),
          stderr: testResult.stderr.trim(),
        });
      }

      const testCommand = testResult.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .pop();
      if (!testCommand) {
        return json({ ok: false, error: 'test-command 门禁没有输出测试命令' });
      }

      let maxFixRounds = 3;
      try {
        const cfg = await readJsonFile('workflow/auto.config.json', {});
        const candidate = Number(cfg?.maxFixRounds);
        if (Number.isFinite(candidate) && candidate >= 1) {
          maxFixRounds = Math.min(10, Math.floor(candidate));
        }
      } catch {
        maxFixRounds = 3;
      }

      let mcpServers = [];
      const mcpPath = path.join(ROOT, 'mcp.config.json');
      if (fs.existsSync(mcpPath)) {
        try {
          const mcp = await readJsonFile('mcp.config.json', {});
          if (Array.isArray(mcp?.servers)) {
            mcpServers = mcp.servers.map((server) => ({
              name: server.name,
              title: server.title,
              description: server.description,
              policy: server.policy || 'read-only',
              allowedRoles: server.allowedRoles || [],
              recommendedTools: server.recommendedTools || [],
              notes: server.notes || '',
            }));
          }
        } catch (error) {
          return json({
            ok: false,
            error: `mcp.config.json 解析失败，请先修正 MCP 清单: ${errorToText(error)}`,
          });
        }
      }

      const actualChangeId = await uniqueChangeId(changeId);
      if (await loadState(actualChangeId)) {
        return json({ ok: false, error: `changeId=${actualChangeId} 已存在运行状态，请换一个 id` });
      }

      const runDir = path.join(ROOT, 'workflow', 'runs', actualChangeId);
      if (fs.existsSync(runDir)) {
        return json({ ok: false, error: `运行目录已存在: workflow/runs/${actualChangeId}` });
      }

      const startCommit = (await git(['rev-parse', 'HEAD'])).stdout.trim();
      if (!startCommit) {
        return json({ ok: false, error: '无法读取 HEAD 提交' });
      }

      const autoBranch = `auto/${actualChangeId}`;
      const switchResult = await git(['switch', '-c', autoBranch]);
      if (switchResult.exitCode !== 0) {
        return json({
          ok: false,
          error: `创建自动分支失败: ${switchResult.stderr.trim() || switchResult.stdout.trim()}`,
        });
      }

      try {
        await fsp.mkdir(runDir, { recursive: true });
        await fsp.writeFile(path.join(runDir, 'requirement.md'), requirementText, 'utf8');
      } catch (error) {
        await git(['switch', branch]);
        return json({ ok: false, error: `写入需求文件失败: ${errorToText(error)}` });
      }

      const state = {
        changeId: actualChangeId,
        requestedChangeId: changeId,
        autoBranch,
        baseBranch: branch,
        startCommit,
        requirementPath: `workflow/runs/${actualChangeId}/requirement.md`,
        testCommand,
        maxFixRounds,
        specCommit: null,
        testCommit: null,
        commits: [],
        mcpServers,
        failed: false,
        merged: false,
        createdAt: new Date().toISOString(),
      };
      await saveState(state);

      return json({
        ok: true,
        state,
        testCommand,
        maxFixRounds,
        mcpServers,
      });
    } catch (error) {
      return json({ ok: false, error: errorToText(error) });
    }
  },
};
