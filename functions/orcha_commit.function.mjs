import {
  git,
  gitStatusEntries,
  loadState,
  saveState,
  json,
  errorToText,
  isValidChangeId,
} from './shared.mjs';

const STAGES = {
  spec: '更新产品规格',
  test: '更新测试设计',
  feat: '实现需求',
  chore: '归档变更',
  docs: '自动交付报告',
  wip: '自动流程失败',
};

export default {
  name: 'orcha_commit',
  description:
    '把当前工作区全部改动提交到自动分支（git add -A + git commit），并更新 Orcha 运行状态。stage: spec | test | feat | chore | docs | wip。spec/test 提交会自动记录 SpecCommit/TestCommit，供后续 ownership 门禁使用。成功返回 commit SHA 与最新 state；无改动或提交失败返回 {ok:false,error}。',
  parameters: {
    changeId: {
      type: 'string',
      required: true,
      description: 'orcha_start 返回的 state.changeId。',
    },
    stage: {
      type: 'enum',
      required: true,
      values: ['spec', 'test', 'feat', 'chore', 'docs', 'wip'],
      description: '提交阶段/类型。',
    },
    summary: {
      type: 'string',
      required: false,
      description: '提交信息摘要（可选；默认用该阶段的标准摘要）。',
    },
  },
  execute: async ({ changeId, stage, summary }) => {
    try {
      if (!isValidChangeId(changeId)) {
        return json({ ok: false, error: `无效的 changeId: ${changeId}` });
      }
      if (!Object.prototype.hasOwnProperty.call(STAGES, stage)) {
        return json({ ok: false, error: `不支持的 stage: ${stage}` });
      }

      const state = await loadState(changeId);
      if (!state) {
        return json({ ok: false, error: `找不到 changeId=${changeId} 的运行状态` });
      }

      const currentBranch = (await git(['branch', '--show-current'])).stdout.trim();
      if (currentBranch !== state.autoBranch) {
        return json({
          ok: false,
          stage,
          error: `当前分支是 ${currentBranch || '(detached)'}，不是自动分支 ${state.autoBranch}；未提交，避免污染基础分支。`,
        });
      }

      const entries = await gitStatusEntries();
      if (entries.length === 0) {
        return json({ ok: false, stage, error: '工作区没有可提交的改动' });
      }

      const rawSummary = String(summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const commitSummary = rawSummary || STAGES[stage];
      const message = `${stage}(${changeId}): ${commitSummary}`;

      const add = await git(['add', '-A']);
      if (add.exitCode !== 0) {
        return json({ ok: false, stage, error: `git add 失败: ${add.stderr.trim() || add.stdout.trim()}` });
      }

      const commit = await git(['commit', '-m', message]);
      if (commit.exitCode !== 0) {
        return json({
          ok: false,
          stage,
          error: `git commit 失败: ${commit.stderr.trim() || commit.stdout.trim()}`,
          exitCode: commit.exitCode,
        });
      }

      const shaResult = await git(['rev-parse', 'HEAD']);
      const sha = shaResult.stdout.trim();
      if (shaResult.exitCode !== 0 || !sha) {
        return json({ ok: false, stage, error: '提交似乎成功，但无法读取新的 HEAD SHA' });
      }

      const record = { stage, sha, message, at: new Date().toISOString() };
      state.commits = Array.isArray(state.commits) ? state.commits : [];
      state.commits.push(record);
      if (stage === 'spec') state.specCommit = sha;
      if (stage === 'test') state.testCommit = sha;
      state.lastCommit = sha;
      await saveState(state);

      return json({ ok: true, sha, stage, message, state });
    } catch (error) {
      return json({ ok: false, stage, error: errorToText(error) });
    }
  },
};
