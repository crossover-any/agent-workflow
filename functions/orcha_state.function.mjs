import {
  git,
  loadState,
  json,
  errorToText,
  isValidChangeId,
} from './shared.mjs';

export default {
  name: 'orcha_state',
  description:
    '读取某次自动交付的运行状态（只读）：changeId、自动/基础分支、SpecCommit/TestCommit、所有阶段提交、测试命令、是否失败/已合并，以及当前 Git 分支。用于写报告和排查。',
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
      const currentBranch = (await git(['branch', '--show-current'])).stdout.trim();
      return json({ ok: true, currentBranch, state });
    } catch (error) {
      return json({ ok: false, error: errorToText(error) });
    }
  },
};
