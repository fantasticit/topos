import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { runProcess } from './process.mjs';

export const TOPOS = fileURLToPath(
  new URL('../../packages/topos-cli/bin/topos.mjs', import.meta.url),
);

function decode(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function observeTopos(state, record) {
  const event = record?.kind === 'event' ? record.event : undefined;
  switch (event?.type) {
    case 'run.started':
      state.sessionId ??= event.sessionId;
      break;
    case 'run.finished':
      state.terminal = event.status;
      state.usage = event.usage;
      state.errorCode = event.error?.code ?? state.errorCode;
      break;
    case 'tool.finished': {
      state.tools++;
      const failed = event.status !== 'ok';
      state.toolFailures += Number(failed);
      const name = event.name;
      if (['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'].includes(name)) {
        const stats = (state.toolStats[name] ??= { done: 0, failed: 0 });
        stats.done++;
        stats.failed += Number(failed);
      }
      break;
    }
    case 'error':
      state.errorCode = event.error?.code ?? state.errorCode;
      break;
  }
}

const CODEX_ACTIONS = new Set(['command_execution', 'file_change', 'mcp_tool_call', 'web_search']);

function observeCodex(state, record) {
  switch (record?.type) {
    case 'thread.started':
      state.sessionId ??= record.thread_id;
      break;
    case 'turn.completed':
    case 'turn.failed':
      state.terminal = record.type === 'turn.completed' ? 'ok' : 'failed';
      if (record.usage) {
        const u = record.usage;
        state.usage = {
          inputTokens: u.input_tokens,
          cacheReadTokens: u.cached_input_tokens,
          outputTokens: u.output_tokens,
          reasoningOutputTokens: u.reasoning_output_tokens,
        };
      }
      break;
    case 'item.completed': {
      const item = record.item;
      if (CODEX_ACTIONS.has(item?.type)) {
        state.tools++;
        state.toolFailures += Number(item.status === 'failed' || Number(item.exit_code ?? 0) !== 0);
      }
      break;
    }
  }
}

function observation(observe) {
  const state = { tools: 0, toolFailures: 0, toolStats: {} };
  return { state, line: (line) => observe(state, decode(line)) };
}

function parse(stdout, observe) {
  const { state, line } = observation(observe);
  stdout.split('\n').forEach(line);
  return state;
}

export const parseTopos = (stdout) => parse(stdout, observeTopos);
export const parseCodex = (stdout) => parse(stdout, observeCodex);

export function runtimeConfig(env = process.env) {
  const required = ['TOPOS_MODEL', 'TOPOS_MODEL_BASE_URL'];
  const missing = required.filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new Error(`Topos 缺少环境变量 ${missing.join(', ')}`);
  }
  const origin = new URL(env.TOPOS_MODEL_BASE_URL).origin;
  const usageScope = env.TOPOS_MODEL_USAGE_SCOPE;
  if (usageScope && !['cache-included', 'cache-excluded'].includes(usageScope)) {
    throw new Error('TOPOS_MODEL_USAGE_SCOPE 仅支持 cache-included 或 cache-excluded');
  }
  return {
    comparison: 'configured-stacks',
    toposModel: env.TOPOS_MODEL,
    toposOrigin: origin,
    toposInputScope: usageScope ?? null,
    codexModel: env.EVAL_CODEX_MODEL ?? 'cli-default',
    codexAuth: env.CODEX_API_KEY || env.OPENAI_API_KEY ? 'api-key' : 'local-login',
  };
}

function childEnv(env) {
  const allowed = [
    'PATH',
    'HOME',
    'TMPDIR',
    'TMP',
    'TEMP',
    'SystemRoot',
    'SystemDrive',
    'USERPROFILE',
    'LANG',
    'LC_ALL',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'NODE_EXTRA_CA_CERTS',
    'CODEX_HOME',
    'CODEX_API_KEY',
    'OPENAI_API_KEY',
  ];
  return Object.fromEntries(
    allowed.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]),
  );
}

async function toposTrial({
  prompt,
  workspace,
  sessionId,
  timeoutMs,
  meterUrl,
  excludedMs,
  queueMs,
  executable = TOPOS,
  budgetAware = false,
}) {
  const env = {
    ...childEnv(process.env),
    TOPOS_HOME: workspace.home,
    TOPOS_USER: 'local',
    TOPOS_WORKSPACE: 'eval',
    TOPOS_MODEL: process.env.TOPOS_MODEL,
    TOPOS_MODEL_BASE_URL: meterUrl ?? process.env.TOPOS_MODEL_BASE_URL,
    TOPOS_MODEL_API_KEY: meterUrl ? 'local-meter' : process.env.TOPOS_MODEL_API_KEY,
    TOPOS_MODEL_FILL_USAGE: process.env.TOPOS_MODEL_FILL_USAGE,
    TOPOS_MODEL_USAGE_SCOPE: process.env.TOPOS_MODEL_USAGE_SCOPE,
    TOPOS_MODEL_CONTEXT_WINDOW: process.env.TOPOS_MODEL_CONTEXT_WINDOW,
    TOPOS_SANDBOX_MODE: 'workspace-write',
  };
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;
  const args = [
    executable,
    'run',
    '--json',
    '--max-turns',
    '100',
    ...(budgetAware ? ['--budget-ms', String(timeoutMs)] : []),
    ...(sessionId ? ['--session', sessionId] : []),
    prompt,
  ];
  const { state, line } = observation(observeTopos);
  const result = await runProcess(process.execPath, args, {
    cwd: workspace.files,
    env,
    timeoutMs,
    excludedMs,
    queueMs,
    onStdoutLine: line,
  });
  return { ...result, ...state };
}

async function codexTrial({
  prompt,
  workspace,
  sessionId,
  timeoutMs,
  meterUrl,
  excludedMs,
  queueMs,
}) {
  const model = process.env.EVAL_CODEX_MODEL;
  const codexHome = path.join(workspace.home, 'codex');
  if (meterUrl !== undefined) {
    await mkdir(codexHome, { recursive: true, mode: 0o700 });
  }
  const provider =
    meterUrl === undefined
      ? []
      : [
          '-c',
          'model_provider="eval-meter"',
          '-c',
          'model_providers.eval-meter.name="Eval meter"',
          '-c',
          `model_providers.eval-meter.base_url=${JSON.stringify(meterUrl)}`,
          '-c',
          'model_providers.eval-meter.wire_api="responses"',
          '-c',
          'model_providers.eval-meter.env_key="EVAL_METER_KEY"',
          '-c',
          'model_providers.eval-meter.supports_websockets=false',
        ];
  const args = [
    ...provider,
    '-a',
    'never',
    'exec',
    '--json',
    '--ignore-user-config',
    '--sandbox',
    'workspace-write',
    ...(model ? ['--model', model] : []),
    ...(sessionId ? ['resume', sessionId] : []),
    '-',
  ];
  const { state, line } = observation(observeCodex);
  const result = await runProcess(process.env.EVAL_CODEX_BIN ?? 'codex', args, {
    cwd: workspace.files,
    env: {
      ...childEnv(process.env),
      ...(meterUrl === undefined
        ? {}
        : {
            EVAL_METER_KEY: 'local-meter',
            CODEX_API_KEY: undefined,
            OPENAI_API_KEY: undefined,
            NO_PROXY: '127.0.0.1,localhost',
            no_proxy: '127.0.0.1,localhost',
            CODEX_HOME: codexHome,
          }),
    },
    input: prompt,
    timeoutMs,
    excludedMs,
    queueMs,
    onStdoutLine: line,
  });
  return { ...result, ...state };
}

export const ENGINES = { topos: toposTrial, codex: codexTrial };

export function comparisonEngines(baseline) {
  return {
    before: (options) => toposTrial({ ...options, executable: baseline }),
    after: (options) => toposTrial({ ...options, budgetAware: true }),
  };
}
