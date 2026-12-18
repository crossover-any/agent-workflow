import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { resolveWorkspacePath, errorToText, json } from './shared.mjs';

export default {
  name: 'fs_write',
  description:
    '创建或覆盖工作区内的一个文本文件（相对工作区根），父目录会自动创建。成功返回 JSON；不能写入 .git/.env/.orcha 等受保护路径。',
  parameters: {
    path: {
      type: 'string',
      required: true,
      description: '相对工作区根的文件路径，例如 "openspec/changes/<id>/proposal.md"。',
    },
    content: {
      type: 'string',
      required: true,
      description: '要写入的完整文件内容（UTF-8）。',
    },
  },
  execute: async ({ path: inputPath, content }) => {
    try {
      const { abs, rel } = resolveWorkspacePath(inputPath);
      let stat = null;
      try {
        stat = await fsp.stat(abs);
      } catch {
        // file does not exist yet
      }
      if (stat && stat.isDirectory()) {
        return json({ ok: false, error: `目标是目录而不是文件: ${rel}` });
      }
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.writeFile(abs, String(content ?? ''), 'utf8');
      return json({ ok: true, path: rel, bytes: Buffer.byteLength(String(content ?? ''), 'utf8') });
    } catch (error) {
      return json({ ok: false, error: errorToText(error) });
    }
  },
};
