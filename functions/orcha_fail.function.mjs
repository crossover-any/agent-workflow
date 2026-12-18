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
  name: 'orcha_fail',
  description:
    '失败收尾：在自动分支上把未提交改动（含失败报告）提交为 WIP，然后切回基础分支；自动分支和 WIP 保留供检查。不会合并，也不会 push。应在写好 report.md 后调用。',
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

      const current = (await git(['branch', '--show-current'])).stdout.trim();
      let wipCommit = null;

      if (current === state.autoBranch) {
        const entries = await gitStatusEntries();
        if (entries.length > 0) {
          const add = await git(['add', '-A']);
          if (add.exitCode !== 0) {
            return json({ ok: false, error: `git add 失败: ${add.stderr.trim() || add.stdout.trim()}` });
          }
          const commit = await git(['commit', '-m', `wip(${changeId}): auto workflow failed`]);
          if (commit.exitCode !== 0) {
            return json({
              ok: false,
              error: `WIP 提交失败: ${commit.stderr.trim() || commit.stdout.trim()}`,
              exitCode: commit.exitCode,
            });
          }
          wipCommit = (await git(['rev-parse', 'HEAD'])).stdout.trim();
        }

        const switched = await git(['switch', state.baseBranch]);
        if (switched.exitCode !== 0) {
          return json({
            ok: false,
            error: `失败后切回基础分支 ${state.baseBranch} 失败: ${switched.stderr.trim() || switched.stdout.trim()}`,
            stayedOn: current,
            wipCommit,
          });
        }

        state.failed = true;
        state.failedAt = new Date().toISOString();
        state.wipCommit = wipCommit;
        await saveState(state);
        return json({
          ok: true,
          switchedToBase: true,
          baseBranch: state.baseBranch,
          autoBranch: state.autoBranch,
          wipCommit,
          state,
        });
      }

      if (current === state.baseBranch) {
        state.failed = true;
        state.failedAt = new Date().toISOString();
        await saveState(state);
        return json({
          ok: true,
          switchedToBase: false,
          alreadyOnBase: true,
          baseBranch: state.baseBranch,
          autoBranch: state.autoBranch,
          wipCommit,
          state,
        });
      }

      return json({
        ok: false,
        error: `当前分支是 ${current || '(detached)'}，既不是自动分支 ${state.autoBranch} 也不是基础分支 ${state.baseBranch}；未移动分支`,
      });
    } catch (error) {
      return json({ ok: false, error: errorToText(error) });
    }
  },
};
