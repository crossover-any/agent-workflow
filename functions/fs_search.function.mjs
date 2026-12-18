import { promises as fsp } from 'node:fs';
import path from 'node:path';
import {
  ROOT,
  resolveWorkspacePath,
  errorToText,
  shouldSkipDir,
  isBlockedRelPath,
} from './shared.mjs';

export default {
  name: 'fs_search',
  description:
    '按正则表达式搜索工作区文本文件，返回 "相对路径:行号: 内容" 的匹配行。默认忽略 .git、node_modules、target、二进制文件等，最多返回 50 条。',
  parameters: {
    pattern: {
      type: 'string',
      required: true,
      description: 'JavaScript 正则表达式文本，例如 "class OrderService" 或 "TODO|FIXME"。',
    },
    path: {
      type: 'string',
      required: false,
      default: '.',
      description: '搜索根路径（相对工作区根），默认 "."。',
    },
    ignoreCase: {
      type: 'boolean',
      required: false,
      default: false,
      description: '是否忽略大小写，默认 false。',
    },
    maxResults: {
      type: 'number',
      required: false,
      default: 50,
      description: '最多返回多少条匹配，默认 50（最大 200）。',
    },
  },
  execute: async ({ pattern, path: inputPath = '.', ignoreCase = false, maxResults = 50 }) => {
    try {
      let regex;
      try {
        regex = new RegExp(String(pattern), ignoreCase ? 'i' : '');
      } catch (error) {
        return `ERROR: 无效正则表达式: ${errorToText(error)}`;
      }

      const limit = Math.max(1, Math.min(200, Number(maxResults) || 50));
      const { abs, rel } = resolveWorkspacePath(inputPath, { allowRoot: true });
      const matches = [];
      let truncated = false;

      async function searchFile(fileAbs) {
        if (matches.length >= limit) {
          truncated = true;
          return;
        }
        const fileRel = path.relative(ROOT, fileAbs).split(path.sep).join('/');
        if (isBlockedRelPath(fileRel)) return;
        let stat;
        try {
          stat = await fsp.stat(fileAbs);
        } catch {
          return;
        }
        if (!stat.isFile() || stat.size > 512 * 1024) return;

        let buffer;
        try {
          buffer = await fsp.readFile(fileAbs);
        } catch {
          return;
        }
        if (buffer.includes(0)) return; // likely binary
        const text = buffer.toString('utf8');
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          if (matches.length >= limit) {
            truncated = true;
            return;
          }
          regex.lastIndex = 0;
          if (regex.test(lines[i])) {
            const value = lines[i].length > 300 ? `${lines[i].slice(0, 300)}...` : lines[i];
            matches.push(`${fileRel}:${i + 1}: ${value}`);
          }
        }
      }

      async function walk(dirAbs) {
        if (matches.length >= limit) {
          truncated = true;
          return;
        }
        let entries;
        try {
          entries = await fsp.readdir(dirAbs, { withFileTypes: true });
        } catch {
          return;
        }
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
          if (matches.length >= limit) {
            truncated = true;
            return;
          }
          const childAbs = path.join(dirAbs, entry.name);
          const childRel = path.relative(ROOT, childAbs).split(path.sep).join('/');
          if (entry.isDirectory()) {
            if (shouldSkipDir(entry.name) || isBlockedRelPath(childRel)) continue;
            await walk(childAbs);
          } else if (entry.isFile()) {
            await searchFile(childAbs);
          }
        }
      }

      const stat = await fsp.stat(abs);
      if (stat.isFile()) {
        await searchFile(abs);
      } else {
        await walk(abs);
      }

      if (!matches.length) return 'No matches.';
      if (truncated) matches.push(`... （结果超过 ${limit} 条，已截断）`);
      return matches.join('\n');
    } catch (error) {
      return `ERROR: ${errorToText(error)}`;
    }
  },
};
