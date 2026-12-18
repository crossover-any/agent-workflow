import {
  runGate,
  gitStatusEntries,
  parseRunTestsOutput,
  loadState,
  json,
  errorToText,
  isValidChangeId,
} from './shared.mjs';

const OUTPUT_LIMIT = 12000;

function combineOutput(result) {
  return [result.stdout ?? '', result.stderr ?? '']
    .map((part) => String(part).trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, OUTPUT_LIMIT);
}

function productViolations(entries, changeId) {
  const changePrefix = `openspec/changes/${changeId}/`;
  const runPrefix = `workflow/runs/${changeId}/`;
  return entries
    .map((entry) => entry.path.replace(/\\/g, '/'))
    .filter((filePath) => !filePath.startsWith(changePrefix) && !filePath.startsWith(runPrefix));
}

function testViolations(entries, changeId) {
  const changePrefix = `openspec/changes/${changeId}/`;
  const testsFile = `openspec/changes/${changeId}/tests.md`;
  return entries
    .map((entry) => entry.path.replace(/\\/g, '/'))
    .filter((filePath) => {
      if (filePath.startsWith(changePrefix) && filePath !== testsFile) return true;
      if (filePath.startsWith('openspec/specs/')) return true;
      return false;
    });
}

export default {
  name: 'orcha_gate',
  description:
    '运行一道 Orcha 门禁并返回结构化 JSON。mode: product | tests | ownership | run-tests | archive。product/tests 额外检查角色文件权限；ownership 使用运行状态里的 SpecCommit/TestCommit；run-tests 返回 testExit/testLog/tail；archive 校验并归档。控制器必须依据返回的 ok 字段决定是否继续。',
  parameters: {
    changeId: {
      type: 'string',
      required: true,
      description: 'orcha_start 返回的 state.changeId。',
    },
    mode: {
      type: 'enum',
      required: true,
      values: ['product', 'tests', 'ownership', 'run-tests', 'archive'],
      description: '要运行的门禁模式。',
    },
  },
  execute: async ({ changeId, mode }) => {
    try {
      if (!isValidChangeId(changeId)) {
        return json({ ok: false, mode, error: `无效的 changeId: ${changeId}` });
      }

      if (mode === 'ownership') {
        const state = await loadState(changeId);
        if (!state) {
          return json({ ok: false, mode, error: `找不到 changeId=${changeId} 的运行状态` });
        }
        if (!state.specCommit) {
          return json({ ok: false, mode, error: '还没有 spec 提交（SpecCommit），不能运行 ownership 门禁' });
        }
        if (!state.testCommit) {
          return json({ ok: false, mode, error: '还没有 test 提交（TestCommit），不能运行 ownership 门禁' });
        }
        const result = await runGate('ownership', changeId, [
          '-SpecCommit',
          state.specCommit,
          '-TestCommit',
          state.testCommit,
        ]);
        return json({
          ok: result.exitCode === 0,
          mode,
          changeId,
          specCommit: state.specCommit,
          testCommit: state.testCommit,
          exitCode: result.exitCode,
          output: combineOutput(result),
        });
      }

      if (mode === 'run-tests') {
        const result = await runGate('run-tests', changeId);
        const parsed = parseRunTestsOutput(result.stdout);
        const effectiveExit = parsed.testExit !== undefined ? parsed.testExit : result.exitCode;
        return json({
          ok: effectiveExit === 0,
          mode,
          changeId,
          exitCode: result.exitCode,
          testCommand: parsed.testCommand,
          testExit: parsed.testExit,
          testLog: parsed.testLog,
          tail: parsed.tail,
          output: combineOutput(result),
        });
      }

      if (mode === 'product' || mode === 'tests') {
        const result = await runGate(mode, changeId);
        const entries = await gitStatusEntries();
        const violations =
          mode === 'product' ? productViolations(entries, changeId) : testViolations(entries, changeId);
        return json({
          ok: result.exitCode === 0 && violations.length === 0,
          mode,
          changeId,
          exitCode: result.exitCode,
          violations,
          output: combineOutput(result),
        });
      }

      if (mode === 'archive') {
        const result = await runGate('archive', changeId);
        return json({
          ok: result.exitCode === 0,
          mode,
          changeId,
          exitCode: result.exitCode,
          output: combineOutput(result),
        });
      }

      return json({ ok: false, mode, error: `不支持的门禁模式: ${mode}` });
    } catch (error) {
      return json({ ok: false, mode, changeId, error: errorToText(error) });
    }
  },
};
