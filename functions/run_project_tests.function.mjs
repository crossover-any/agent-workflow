import {
  runGate,
  parseRunTestsOutput,
  json,
  errorToText,
  isValidChangeId,
} from './shared.mjs';

export default {
  name: 'run_project_tests',
  description:
    '运行项目测试命令（由 workflow/auto.config.json 的 testCommand 或项目测试入口解析），把日志写入 workflow/runs/<changeId>/test.log，并返回 JSON：ok、testExit、testCommand、testLog、tail。角色可用它自行验证代码或复跑验收测试；不改业务代码，也不做门禁判定。',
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
      const result = await runGate('run-tests', changeId);
      const parsed = parseRunTestsOutput(result.stdout);
      const effectiveExit = parsed.testExit !== undefined ? parsed.testExit : result.exitCode;
      return json({
        ok: effectiveExit === 0,
        changeId,
        exitCode: result.exitCode,
        testCommand: parsed.testCommand,
        testExit: parsed.testExit,
        testLog: parsed.testLog,
        tail: parsed.tail,
        output: [result.stdout, result.stderr]
          .map((part) => String(part || '').trim())
          .filter(Boolean)
          .join('\n')
          .slice(0, 8000),
      });
    } catch (error) {
      return json({ ok: false, error: errorToText(error) });
    }
  },
};
