import { promises as fsp } from 'node:fs';
import { resolveWorkspacePath, errorToText, json } from './shared.mjs';

export default {
  name: 'fs_edit',
  description:
    '对工作区文本文件做精确查找替换。oldText 必须唯一匹配（默认）；如需全部替换把 replaceAll 设为 true。返回 JSON；不会自动改变换行风格。',
  parameters: {
    path: {
      type: 'string',
      required: true,
      description: '相对工作区根的文件路径。',
    },
    oldText: {
      type: 'string',
      required: true,
      description: '要被替换的原文片段；必须与文件内容逐字符匹配（缩进也算）。',
    },
    newText: {
      type: 'string',
      required: true,
      description: '替换后的文本；留空表示删除该片段。',
    },
    replaceAll: {
      type: 'boolean',
      required: false,
      default: false,
      description: 'true 时替换全部匹配；默认 false，仅允许唯一匹配。',
    },
  },
  execute: async ({ path: inputPath, oldText, newText, replaceAll = false }) => {
    try {
      const { abs, rel } = resolveWorkspacePath(inputPath);
      const original = await fsp.readFile(abs, 'utf8');
      if (!oldText) return json({ ok: false, error: 'oldText 不能为空' });

      let oldValue = String(oldText);
      let newValue = String(newText ?? '');
      let file = original;

      if (!file.includes(oldValue)) {
        // Tolerate LF prompt text against CRLF files.
        if (file.includes('\r\n') && !oldValue.includes('\r')) {
          const crlfOld = oldValue.replace(/\r?\n/g, '\r\n');
          if (file.includes(crlfOld)) {
            oldValue = crlfOld;
            newValue = newValue.replace(/\r?\n/g, '\r\n');
          }
        }
      }

      const firstIndex = file.indexOf(oldValue);
      if (firstIndex === -1) {
        return json({ ok: false, error: `未找到 oldText（文件: ${rel}）；请先 fs_read 确认原文。` });
      }

      const occurrences = file.split(oldValue).length - 1;
      if (!replaceAll && occurrences !== 1) {
        return json({
          ok: false,
          error: `oldText 在 ${rel} 中出现了 ${occurrences} 次，无法唯一匹配；请提供更多上下文或设 replaceAll=true。`,
        });
      }

      file = replaceAll ? file.split(oldValue).join(newValue) : file.replace(oldValue, () => newValue);
      await fsp.writeFile(abs, file, 'utf8');
      return json({ ok: true, path: rel, replacements: replaceAll ? occurrences : 1 });
    } catch (error) {
      return json({ ok: false, error: errorToText(error) });
    }
  },
};
