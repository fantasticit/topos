import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export const LOCAL_CLIENTS = [
  { id: 'codex', name: 'Codex', description: '使用本机 Codex 的登录状态读取模型。' },
  {
    id: 'claude-code',
    name: 'Claude Code',
    description: '使用本机 Claude Code 的 API 密钥或推理提供商配置读取模型。',
  },
] as const;
export type LocalClient = (typeof LOCAL_CLIENTS)[number]['id'];
export type JsonObject = Record<string, unknown>;
export type RunLocalClient = (
  args: readonly string[],
  input: string,
  signal?: AbortSignal,
  followup?: (frame: JsonObject) => string | undefined,
) => AsyncIterable<JsonObject>;

export function objectOf(value: unknown): JsonObject {
  return typeof value === 'object' && value !== null ? (value as JsonObject) : {};
}

export function localClientError(client: LocalClient, reason: 'missing' | 'auth' | 'failed') {
  const name = client === 'codex' ? 'Codex' : 'Claude Code';
  const messages = {
    missing: `未找到本机 ${name}。请在终端安装后重试。`,
    auth:
      client === 'codex'
        ? 'Codex 尚未登录。请在终端完成登录后重试。'
        : 'Claude Code 缺少可用的认证。请配置 API 密钥或受支持的推理提供商后重试。',
    failed: `${name} 无法完成请求。请检查客户端版本、网络和所选模型是否可用后重试。`,
  };
  return new Error(messages[reason]);
}

export async function executableOf(client: LocalClient, env: NodeJS.ProcessEnv): Promise<string> {
  const name = client === 'codex' ? 'codex' : 'claude';
  const dirs = [
    ...(env.PATH ?? '').split(':').filter((part) => part.startsWith('/')),
    join(homedir(), '.local/bin'),
    join(homedir(), '.npm-global/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  const candidates = dirs.map((directory) => join(directory, name));
  if (client === 'codex') {
    candidates.push(
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
    );
  }
  for (const file of candidates) {
    if (
      await access(file, constants.X_OK).then(
        () => true,
        () => false,
      )
    ) {
      return file;
    }
  }
  throw localClientError(client, 'missing');
}

/** 明确传入认证设置，让隔离模式继续跳过用户的扩展和工具配置。 */
async function claudeAuthSettings(env: NodeJS.ProcessEnv) {
  const configDir = env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude');
  const text = await readFile(join(configDir, 'settings.json'), 'utf8').catch((error: unknown) => {
    if (objectOf(error).code === 'ENOENT') {
      return undefined;
    }
    throw localClientError('claude-code', 'failed');
  });
  if (text === undefined) {
    return undefined;
  }
  let helper: unknown;
  try {
    helper = objectOf(JSON.parse(text)).apiKeyHelper;
  } catch {
    throw localClientError('claude-code', 'failed');
  }
  if (typeof helper !== 'string' || helper.trim() === '') {
    return undefined;
  }
  const dir = await mkdtemp(join(tmpdir(), 'topos-claude-auth-'));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  const path = join(dir, 'settings.json');
  try {
    await writeFile(path, JSON.stringify({ apiKeyHelper: helper }), { mode: 0o600 });
    return { path, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export function runLocalClient(client: LocalClient, env: NodeJS.ProcessEnv): RunLocalClient {
  return async function* (args, input, signal, followup) {
    const executable = await executableOf(client, env);
    const settings = client === 'claude-code' ? await claudeAuthSettings(env) : undefined;
    try {
      const launchArgs = settings === undefined ? args : [...args, '--settings', settings.path];
      yield* runProcess(client, executable, env, launchArgs, input, signal, followup);
    } finally {
      await settings?.cleanup();
    }
  };
}

async function* runProcess(
  client: LocalClient,
  executable: string,
  env: NodeJS.ProcessEnv,
  args: readonly string[],
  input: string,
  signal: AbortSignal | undefined,
  followup: ((frame: JsonObject) => string | undefined) | undefined,
) {
  signal?.throwIfAborted();
  const child = spawn(executable, args, {
    cwd: tmpdir(),
    env,
    detached: true,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.resume();
  child.stdin.on('error', () => undefined);
  const closed = new Promise<number | null>((resolve) => {
    child.once('close', resolve);
    child.once('error', () => resolve(null));
  });
  const stop = () => {
    if (child.pid !== undefined) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // 进程组可能已经退出。
      }
    }
  };
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted === true) {
    stop();
  }
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    if (followup === undefined) {
      child.stdin.end(input);
    } else {
      child.stdin.write(input);
    }
    for await (const line of lines) {
      signal?.throwIfAborted();
      let frame: JsonObject;
      try {
        frame = objectOf(JSON.parse(line));
      } catch {
        throw localClientError(client, 'failed');
      }
      const next = followup?.(frame);
      if (next !== undefined) {
        child.stdin.write(next);
      }
      yield frame;
    }
    signal?.throwIfAborted();
    if ((await closed) !== 0) {
      throw localClientError(client, 'failed');
    }
  } finally {
    signal?.removeEventListener('abort', stop);
    lines.close();
    if (child.exitCode === null && child.signalCode === null) {
      stop();
    }
    await closed;
  }
}
