import {
  git,
  gitStatusEntries,
  loadState,
  saveState,
  json,
  errorToText,
  isValidChangeId,
} from './shared.mjs';

export default {
  name: 'orcha_finish',
  description:
    '成功收尾：确认工作区干净后切回基础分支，并把自动分支 fast-forward 合并进去。失败时尝试返回自动分支。不会 push。成功返回合并后的分支、HEAD 与 state。',
  parameters: {
    changeId: {
      type: 'string',
      required: true,
      description: 'orcha_start 返回的 state.changeId。',
    },
  },
  execute: async ({ changeId }) => {
    try {
      if (!isValidChangeId(changeId)) {
        return json({ ok: false, error: `无效的 changeId: ${changeId}` });
      }
      const state = await loadState(changeId);
      if (!state) return json({ ok: false, error: `找不到 changeId=${changeId} 的运行状态` });
      if (state.merged) {
        return json({ ok: true, alreadyMerged: true, baseBranch: state.baseBranch, autoBranch: state.autoBranch, state });
      }

      const entries = await gitStatusEntries();
      if (entries.length > 0) {
        return json({
          ok: false,
          error: '工作区还有未提交改动；请先提交报告或处理 WIP，再合并',
          changes: entries.slice(0, 40),
        });
      }

      const current = (await git(['branch', '--show-current'])).stdout.trim();
      if (current !== state.autoBranch) {
        return json({
          ok: false,
          error: `当前分支是 ${current || '(detached)'}，不是自动分支 ${state.autoBranch}`,
        });
      }

      const switched = await git(['switch', state.baseBranch]);
      if (switched.exitCode !== 0) {
        return json({
          ok: false,
          error: `切换到基础分支 ${state.baseBranch} 失败: ${switched.stderr.trim() || switched.stdout.trim()}`,
        });
      }

      const merged = await git(['merge', '--ff-only', state.autoBranch]);
      if (merged.exitCode !== 0) {
        const back = await git(['switch', state.autoBranch]);
        return json({
          ok: false,
          error: `fast-forward 合并失败: ${merged.stderr.trim() || merged.stdout.trim()}`,
          switchedBackToAuto: back.exitCode === 0,
        });
      }

      const head = (await git(['rev-parse', 'HEAD'])).stdout.trim();
      state.merged = true;
      state.mergedAt = new Date().toISOString();
      state.finalCommit = head;
      await saveState(state);

      return json({
        ok: true,
        baseBranch: state.baseBranch,
        autoBranch: state.autoBranch,
        merged: true,
        head,
        state,
      });
    } catch (error) {
      return json({ ok: false, error: errorToText(error) });
    }
  },
};
