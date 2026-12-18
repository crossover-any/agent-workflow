import { promises as fsp } from 'node:fs';
import { resolveWorkspacePath, errorToText } from './shared.mjs';

export default {
  name: 'fs_read',
  description:
    '读取工作区内一个文本文件（相对工作区根）。返回文件原文；出错时返回以 ERROR: 开头的文本。',
  parameters: {
    path: {
      type: 'string',
      required: true,
      description: '相对工作区根的文件路径，例如 "workflow/auto/product.md" 或 "src/App.java"。',
    },
  },
  execute: async ({ path: inputPath }) => {
    try {
      const { abs, rel } = resolveWorkspacePath(inputPath);
      const stat = await fsp.stat(abs);
      if (!stat.isFile()) return `ERROR: 不是普通文件: ${rel}`;
      if (stat.size > 2 * 1024 * 1024) {
        return `ERROR: 文件过大（${stat.size} 字节），超过 2MB 读取上限: ${rel}`;
      }
      return await fsp.readFile(abs, 'utf8');
    } catch (error) {
      return `ERROR: ${errorToText(error)}`;
    }
  },
};
