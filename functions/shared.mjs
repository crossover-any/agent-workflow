// Shared helpers for the Agent Orcha control functions.
// This file is intentionally NOT named *.function.mjs so Orcha does not
// expose it as a tool. It is imported by the function definitions.

import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import * as fs from 'node:fs';
import path from 'node:path';

function resolveWorkspaceRoot() {
  const envRoot = process.env.ORCHA_WORKSPACE || process.env.WORKFLOW_WORKSPACE;
  if (envRoot) return path.resolve(envRoot);

  let dir = process.cwd();
  for (let i = 0; i < 12; i += 1) {
    if (
      fs.existsSync(path.join(dir, 'scripts', 'auto-gate.ps1')) &&
      fs.existsSync(path.join(dir, 'openspec'))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

export const ROOT = resolveWorkspaceRoot();
export const GIT = process.env.ORCHA_GIT || 'git';
export const PWSH =
  process.env.ORCHA_PWSH || (process.platform === 'win32' ? 'pwsh.exe' : 'pwsh');

export function json(value) {
  return JSON.stringify(value, null, 2);
}

export function errorToText(error) {
  return error instanceof Error ? error.message : String(error);
}

export function run(cmd, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: options.cwd || ROOT,
      env: { ...process.env, ...(options.env || {}) },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const maxBuffer = options.maxBuffer ?? 8 * 1024 * 1024;
    let stdout = '';
    let stderr = '';
    let finished = false;
    let timer = null;

    const finish = (result) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    child.stdout.on('data', (chunk) => {
      if (stdout.length < maxBuffer) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < maxBuffer) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      finish({ exitCode: -1, stdout, stderr: `${stderr}\n${errorToText(error)}`.trim() });
    });
    child.on('close', (code) => {
      finish({ exitCode: code === null ? -1 : code, stdout, stderr });
    });

    if (options.timeoutMs) {
      timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // ignore kill failures
        }
        finish({
          exitCode: -1,
          stdout,
          stderr: `${stderr}\nCommand timed out after ${options.timeoutMs}ms`.trim(),
        });
      }, options.timeoutMs);
    }
  });
}

export async function git(args, options = {}) {
  return run(GIT, args, { cwd: ROOT, ...options });
}

export async function gitOk(args, options = {}) {
  const result = await git(args, options);
  return { ...result, ok: result.exitCode === 0 };
}

export async function runGate(mode, changeId, extraArgs = [], options = {}) {
  const args = ['-NoProfile', '-File', path.join(ROOT, 'scripts', 'auto-gate.ps1'), '-Mode', mode];
  if (changeId) args.push('-Change', changeId);
  args.push(...extraArgs);
  return run(PWSH, args, { cwd: ROOT, timeoutMs: options.timeoutMs ?? 30 * 60 * 1000, ...options });
}

export function isValidChangeId(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value) && value.length <= 80;
}

export function sanitizeChangeId(value) {
  const raw = String(value || '').trim().toLowerCase();
  let cleaned = raw
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!cleaned) cleaned = `auto-${Date.now()}`;
  // Every path helper and commit validates change-id as a lowercase, letter-first slug.
  if (!/^[a-z]/.test(cleaned)) cleaned = `auto-${cleaned}`.slice(0, 80);
  return cleaned;
}

export async function changeIdExists(id) {
  if (fs.existsSync(path.join(ROOT, 'openspec', 'changes', id))) return true;

  const archiveDir = path.join(ROOT, 'openspec', 'changes', 'archive');
  if (fs.existsSync(archiveDir)) {
    const entries = await fsp.readdir(archiveDir, { withFileTypes: true });
    if (entries.some((entry) => entry.isDirectory() && (entry.name === id || entry.name.endsWith(`-${id}`)))) {
      return true;
    }
  }

  const branch = await git(['show-ref', '--verify', '--quiet', `refs/heads/auto/${id}`]);
  return branch.exitCode === 0;
}

export async function uniqueChangeId(base) {
  const cleaned = sanitizeChangeId(base);
  let candidate = cleaned;
  for (let n = 2; n < 100; n += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (!(await changeIdExists(candidate))) return candidate;
    candidate = `${cleaned}-${n}`;
  }
  throw new Error(`Unable to allocate a unique change-id for "${base}"`);
}

export function stateDir() {
  return path.join(ROOT, '.orcha', 'state');
}

export function statePath(changeId) {
  if (!isValidChangeId(changeId)) throw new Error(`Invalid changeId: ${changeId}`);
  return path.join(stateDir(), `${changeId}.json`);
}

export async function loadState(changeId) {
  try {
    const text = await fsp.readFile(statePath(changeId), 'utf8');
    return JSON.parse(text);
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function saveState(state) {
  await fsp.mkdir(stateDir(), { recursive: true });
  await fsp.writeFile(statePath(state.changeId), json(state), 'utf8');
  return state;
}

export async function readJsonFile(relPath, fallback = undefined) {
  try {
    let text = await fsp.readFile(path.join(ROOT, relPath), 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return JSON.parse(text);
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback;
    throw error;
  }
}

export async function readTextFile(relPath, fallback = undefined) {
  try {
    const text = await fsp.readFile(path.join(ROOT, relPath), 'utf8');
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback;
    throw error;
  }
}

export function isBlockedRelPath(relPosix) {
  const normalized = relPosix.replace(/\\/g, '/').replace(/^\.\//, '');
  const base = path.posix.basename(normalized);

  if (normalized === '.git' || normalized.startsWith('.git/')) return true;
  if (normalized === '.orcha' || normalized.startsWith('.orcha/')) return true;
  if (normalized === '.orcha-data' || normalized.startsWith('.orcha-data/')) return true;
  if (normalized === '.generated' || normalized.startsWith('.generated/')) return true;
  if (normalized === '.models' || normalized.startsWith('.models/')) return true;
  if (normalized === '.zcode' || normalized.startsWith('.zcode/')) return true;
  if (base === '.env') return true;
  if (base.startsWith('.env.') && base !== '.env.example') return true;
  return false;
}

export function resolveWorkspacePath(inputPath, { allowRoot = false } = {}) {
  const raw = String(inputPath ?? '.').trim() || '.';
  const absolute = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(ROOT, raw);
  const rel = path.relative(ROOT, absolute);

  if (rel === '' && !allowRoot) {
    throw new Error('Path refers to the workspace root, not a file');
  }
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Path is outside the workspace: ${inputPath}`);
  }

  const relPosix = rel.split(path.sep).join('/');
  // Check every prefix so a blocked file cannot be reached through "..".
  for (const segment of relPosix.split('/')) {
    if (segment === '..') throw new Error(`Path traversal is not allowed: ${inputPath}`);
  }
  if (relPosix && isBlockedRelPath(relPosix)) {
    throw new Error(`Access to this path is blocked by workspace policy: ${relPosix}`);
  }

  return { abs: absolute, rel: relPosix };
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.orcha',
  '.orcha-data',
  '.generated',
  '.models',
  'target',
  'dist',
  'build',
  '.next',
  '.idea',
  '.vscode',
]);

export function shouldSkipDir(name) {
  return SKIP_DIRS.has(name);
}

export function parseGitStatusEntries(stdout) {
  const fields = String(stdout || '').split('\0');
  const entries = [];
  for (let i = 0; i < fields.length; i += 1) {
    const record = fields[i];
    if (!record) continue;
    if (record.length < 4) continue;
    const status = record.slice(0, 2);
    const filePath = record.slice(3);
    entries.push({ status, path: filePath });
    if (status[0] === 'R' || status[0] === 'C') i += 1; // skip original path for rename/copy
  }
  return entries;
}

export async function gitStatusEntries() {
  const result = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || 'git status failed');
  }
  return parseGitStatusEntries(result.stdout);
}

export function parseRunTestsOutput(stdout) {
  const pick = (key) => {
    const match = String(stdout || '').match(new RegExp(`^${key}=(.*)$`, 'm'));
    return match ? match[1].trim() : undefined;
  };

  const testCommand = pick('TEST_COMMAND');
  const testLog = pick('TEST_LOG');
  const rawExit = pick('TEST_EXIT');
  const testExit = rawExit !== undefined && rawExit !== '' ? Number(rawExit) : undefined;

  let tail = '';
  if (testLog && fs.existsSync(testLog)) {
    try {
      const text = fs.readFileSync(testLog, 'utf8');
      tail = text.length > 5000 ? text.slice(-5000) : text;
    } catch {
      // ignore log read errors
    }
  }

  return { testCommand, testExit, testLog, tail };
}

export function requireState(changeId) {
  return loadState(changeId).then((state) => {
    if (!state) throw new Error(`找不到 changeId=${changeId} 的 Orcha 运行状态；请先调用 orcha_start`);
    return state;
  });
}
