#!/usr/bin/env node
// Thin DSH -> Agent Orcha bridge.
// Control flow and gates live in Orcha (workflows/ + agents/ + functions/).
// This script only loads .env, ensures the Orcha server is running, submits the
// requirement to the "agent-workflow" workflow and prints the controller's result.

import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT, '.env');
const LOG_DIR = path.join(ROOT, '.orcha', 'logs');
const WORKFLOW_NAME = 'agent-workflow';

function log(message) {
  console.log(`[orcha-bridge] ${message}`);
}

function fail(message) {
  const error = new Error(message);
  error.isBridgeError = true;
  throw error;
}

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  let content = fs.readFileSync(filePath, 'utf8');
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function parseArgs(argv) {
  const args = { requirement: undefined, requirementFile: undefined, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--requirement-file' || arg === '-f') {
      args.requirementFile = argv[++i];
    } else if (arg === '--requirement' || arg === '-r') {
      args.requirement = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (!arg.startsWith('-') && args.requirement === undefined) {
      args.requirement = arg;
    }
  }
  return args;
}

function httpRequest(target, options = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(target);
    } catch {
      reject(new Error(`Invalid URL: ${target}`));
      return;
    }
    const lib = url.protocol === 'https:' ? https : http;
    const payload =
      options.body === undefined ? undefined : Buffer.from(String(options.body), 'utf8');
    const headers = { 'Accept-Encoding': 'identity', ...(options.headers || {}) };
    if (payload) headers['Content-Length'] = String(payload.length);

    const req = lib.request(
      url,
      { method: options.method || 'GET', headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (options.timeoutMs && options.timeoutMs > 0) {
      req.setTimeout(options.timeoutMs, () => {
        req.destroy(new Error(`请求超时（${options.timeoutMs}ms）`));
      });
    }
    if (payload) req.write(payload);
    req.end();
  });
}

function parseJson(text, context) {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    fail(`无法解析 ${context} 的 JSON 响应: ${String(text).slice(0, 300)}`);
  }
}

async function checkHealth(baseUrl) {
  try {
    const response = await httpRequest(`${baseUrl}/health`, { timeoutMs: 2500 });
    if (response.status !== 200) return { ok: false, response };
    const data = parseJson(response.body, '/health');
    return { ok: data?.status === 'ok', response, data };
  } catch {
    return { ok: false };
  }
}

function resolveNodeForLog() {
  return process.execPath;
}

function resolveOrchaCli() {
  const candidates = [];
  if (process.env.ORCHA_CLI) candidates.push(path.resolve(process.env.ORCHA_CLI));
  candidates.push(
    path.join(ROOT, '.orcha', 'runtime', 'node_modules', 'agent-orcha', 'bin', 'cli.js')
  );
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  fail(
    '找不到 Agent Orcha 运行时。请先在项目根运行 `pwsh -NoProfile -File scripts/orcha-setup.ps1`，或在 .env 里设置 ORCHA_CLI。'
  );
}

async function startOrchaServer(baseUrl, port) {
  const cli = resolveOrchaCli();
  const missingModelVars = [];
  if (!process.env.ORCHA_LLM_MODEL || process.env.ORCHA_LLM_MODEL === 'placeholder') {
    missingModelVars.push('ORCHA_LLM_MODEL');
  }
  if (!process.env.ORCHA_LLM_BASE_URL) missingModelVars.push('ORCHA_LLM_BASE_URL');
  if (!process.env.ORCHA_LLM_API_KEY) missingModelVars.push('ORCHA_LLM_API_KEY');
  if (missingModelVars.length > 0) {
    fail(
      `Orcha 尚未配置模型，缺少: ${missingModelVars.join(', ')}。请复制 .env.example 为 .env，填写 ORCHA_LLM_PROFILE（可选，默认 workflow）与 ORCHA_LLM_BASE_URL / ORCHA_LLM_API_KEY / ORCHA_LLM_MODEL 后重试（或先手动启动 Orcha 服务并配置模型）。`
    );
  }
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const outPath = path.join(LOG_DIR, 'server.log');
  const errPath = path.join(LOG_DIR, 'server.err.log');
  const outFd = fs.openSync(outPath, 'a');
  const errFd = fs.openSync(errPath, 'a');

  const env = {
    ...process.env,
    WORKSPACE: ROOT,
    ORCHA_WORKSPACE: ROOT,
    HOST: process.env.ORCHA_ALLOW_REMOTE === 'true' ? process.env.HOST || '0.0.0.0' : '127.0.0.1',
    PORT: String(port),
    P2P_ENABLED: process.env.ORCHA_ALLOW_P2P === 'true' ? 'true' : 'false',
  };

  log(`未发现运行中的 Orcha 服务，正在启动（日志: .orcha/logs/server.log）...`);
  const child = spawn(resolveNodeForLog(), [cli, 'start'], {
    cwd: ROOT,
    env,
    detached: true,
    stdio: ['ignore', outFd, errFd],
    windowsHide: true,
  });
  child.unref();
  fs.closeSync(outFd);
  fs.closeSync(errFd);

  for (let i = 0; i < 120; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 1000));
    // eslint-disable-next-line no-await-in-loop
    const health = await checkHealth(baseUrl);
    if (health.ok) {
      log(`Orcha 服务已启动: ${baseUrl}`);
      return;
    }
  }

  const tail = readLogTail(path.join(LOG_DIR, 'server.err.log')) || readLogTail(outPath);
  fail(`Orcha 服务在 120 秒内没有就绪。${tail ? `\n--- Orcha 日志尾部 ---\n${tail}` : ''}`);
}

function readLogTail(filePath, maxChars = 4000) {
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    return text.length > maxChars ? text.slice(-maxChars) : text;
  } catch {
    return '';
  }
}

async function login(baseUrl) {
  const password = process.env.AUTH_PASSWORD;
  if (!password) return undefined;

  const response = await httpRequest(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
    timeoutMs: 15000,
  });
  if (response.status !== 200) {
    fail(`Orcha 登录失败（HTTP ${response.status}）。请检查 .env 中的 AUTH_PASSWORD 与 Orcha 服务配置。`);
  }
  const raw = response.headers['set-cookie'];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return cookies
    .map((cookie) => String(cookie).split(';')[0])
    .filter(Boolean)
    .join('; ');
}

async function api(baseUrl, cookie, apiPath, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await httpRequest(`${baseUrl}${apiPath}`, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    timeoutMs: options.timeoutMs ?? 30000,
  });
  const data = response.body ? parseJson(response.body, apiPath) : undefined;
  return { status: response.status, data };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法: node scripts/orcha-bridge.mjs --requirement-file <路径> | --requirement "<需求>"');
    return;
  }

  loadDotEnv(ENV_PATH);

  let requirement;
  if (args.requirementFile) {
    const filePath = path.resolve(process.cwd(), args.requirementFile);
    if (!fs.existsSync(filePath)) fail(`需求文件不存在: ${filePath}`);
    requirement = fs.readFileSync(filePath, 'utf8');
  } else if (args.requirement !== undefined) {
    requirement = args.requirement;
  }
  if (!requirement || !requirement.trim()) {
    fail('缺少需求内容。用法: node scripts/orcha-bridge.mjs --requirement-file <路径> 或 --requirement "<需求>"');
  }

  const port = Number(process.env.PORT || 3333);
  if (!Number.isFinite(port) || port <= 0) fail(`无效的 PORT: ${process.env.PORT}`);
  const baseUrl = (process.env.ORCHA_URL || `http://127.0.0.1:${port}`).replace(/\/+$/, '');

  let health = await checkHealth(baseUrl);
  if (!health.ok) {
    await startOrchaServer(baseUrl, port);
    health = await checkHealth(baseUrl);
    if (!health.ok) fail('Orcha 服务启动后 health 检查仍失败');
  }
  if (health.data?.version) log(`Orcha ${health.data.version} 已就绪`);

  const cookie = await login(baseUrl);

  const workflows = await api(baseUrl, cookie, '/api/workflows', { timeoutMs: 15000 });
  if (workflows.status === 401) {
    fail('Orcha 要求认证，但桥接未能登录。请检查 .env 的 AUTH_PASSWORD。');
  }
  if (workflows.status !== 200 || !Array.isArray(workflows.data)) {
    fail(`读取 Orcha 工作流列表失败（HTTP ${workflows.status}）: ${JSON.stringify(workflows.data)}`);
  }
  if (!workflows.data.some((workflow) => workflow.name === WORKFLOW_NAME)) {
    fail(
      `当前 Orcha 服务（${baseUrl}）没有加载工作流 ${WORKFLOW_NAME}。请确认服务的工作目录是项目根、.env 配置正确，且没有被另一个 workspace 的 Orcha 占用端口。`
    );
  }

  log(`提交需求到 Orcha 工作流 ${WORKFLOW_NAME}，等待控制 Agent 完成（可能需要数分钟）...`);
  const run = await api(baseUrl, cookie, `/api/workflows/${encodeURIComponent(WORKFLOW_NAME)}/run`, {
    method: 'POST',
    body: { input: { requirement } },
    timeoutMs: 0,
  });

  if (run.status !== 200) {
    const detail = run.data?.error || JSON.stringify(run.data);
    fail(`Orcha 工作流执行失败（HTTP ${run.status}）: ${detail}`);
  }

  const result = run.data;
  const finalText =
    result?.output?.result ??
    result?.output?.report ??
    (typeof result?.output === 'string' ? result.output : undefined) ??
    (typeof result === 'string' ? result : undefined) ??
    JSON.stringify(result, null, 2);

  process.stdout.write(`${String(finalText).trim()}\n`);
}

main().catch((error) => {
  if (error && error.isBridgeError) {
    console.error(`ORCHA_BRIDGE_ERROR: ${error.message}`);
    process.exit(1);
  }
  console.error(`ORCHA_BRIDGE_ERROR: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exit(1);
});
