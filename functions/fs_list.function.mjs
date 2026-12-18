import { promises as fsp } from 'node:fs';
import path from 'node:path';
import {
  ROOT,
  resolveWorkspacePath,
  errorToText,
  shouldSkipDir,
  isBlockedRelPath,
} from './shared.mjs';

const MAX_ENTRIES = 800;

export default {
  name: 'fs_list',
  description:
    '列出工作区内的文件/目录（相对工作区根）。默认深度 2；自动跳过 .git、node_modules、target、dist 等大目录。返回换行分隔的路径列表。',
  parameters: {
    path: {
      type: 'string',
      required: false,
      default: '.',
      description: '要列出的相对路径，默认工作区根 "."。',
    },
    maxDepth: {
      type: 'number',
      required: false,
      default: 2,
      description: '最大递归深度，默认 2。',
    },
  },
  execute: async ({ path: inputPath = '.', maxDepth = 2 }) => {
    try {
      const { abs, rel } = resolveWorkspacePath(inputPath, { allowRoot: true });
      const rootDepth = rel ? rel.split('/').length : 0;
      const lines = [];
      let truncated = false;

      async function walk(dirAbs, depth) {
        if (lines.length >= MAX_ENTRIES) {
          truncated = true;
          return;
        }
        let entries;
        try {
          entries = await fsp.readdir(dirAbs, { withFileTypes: true });
        } catch (error) {
          lines.push(`ERROR: ${path.relative(ROOT, dirAbs)}: ${errorToText(error)}`);
          return;
        }
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
          if (lines.length >= MAX_ENTRIES) {
            truncated = true;
            return;
          }
          const childAbs = path.join(dirAbs, entry.name);
          const childRel = path.relative(ROOT, childAbs).split(path.sep).join('/');
          if (entry.isDirectory()) {
            if (shouldSkipDir(entry.name) || isBlockedRelPath(childRel)) continue;
            lines.push(`${childRel}/`);
            if (depth < maxDepth) await walk(childAbs, depth + 1);
          } else if (entry.isFile()) {
            if (isBlockedRelPath(childRel)) continue;
            lines.push(childRel);
          }
        }
      }

      const stat = await fsp.stat(abs);
      if (stat.isFile()) {
        lines.push(rel);
      } else {
        await walk(abs, rootDepth + 1);
      }

      if (truncated) lines.push(`... （条目超过 ${MAX_ENTRIES}，已截断；请指定更窄的 path 或更小 maxDepth）`);
      return lines.length ? lines.join('\n') : '(empty)';
    } catch (error) {
      return `ERROR: ${errorToText(error)}`;
    }
  },
};
