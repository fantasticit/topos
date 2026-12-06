/**
 * 本机客户端装没装、登没登录——只看文件与环境，不启动客户端、不读凭据内容。
 *
 * 「装了」= 能找到可执行文件（与真正运行时同一套查找）。
 * 「登录了」按各客户端自己存放认证的位置判断：
 * - Codex：它的主目录下有 `auth.json`（订阅登录与 API 密钥都落在这里）。
 * - Claude Code：环境变量或 `settings.json` 里有静态密钥 / 密钥助手，或配置目录下有凭据文件。
 *   macOS 上订阅登录存在钥匙串里，文件层面看不出来，此时如实给「不知道」（不出现该字段）。
 */
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { executableOf, objectOf, type LocalClient } from './local-model-process.js';

export interface LocalClientDetection {
  readonly installed: boolean;
  /** 缺席表示从文件与环境判断不了（例如凭据只在系统钥匙串里）。 */
  readonly signedIn?: boolean;
}

const CLAUDE_KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'] as const;

async function exists(path: string): Promise<boolean> {
  return access(path, constants.F_OK).then(
    () => true,
    () => false,
  );
}

function filled(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

async function codexSignedIn(env: NodeJS.ProcessEnv): Promise<boolean> {
  const root = env.CODEX_HOME || join(env.HOME || homedir(), '.codex');
  return exists(join(root, 'auth.json'));
}

async function claudeSettings(configDir: string): Promise<Record<string, unknown>> {
  try {
    return objectOf(JSON.parse(await readFile(join(configDir, 'settings.json'), 'utf8')));
  } catch {
    return {};
  }
}

async function claudeSignedIn(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Promise<boolean | undefined> {
  if (CLAUDE_KEYS.some((key) => filled(env[key]))) {
    return true;
  }
  const configDir = env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude');
  const settings = await claudeSettings(configDir);
  const settingsEnv = objectOf(settings.env);
  if (filled(settings.apiKeyHelper) || CLAUDE_KEYS.some((key) => filled(settingsEnv[key]))) {
    return true;
  }
  if (await exists(join(configDir, '.credentials.json'))) {
    return true;
  }
  return platform === 'darwin' ? undefined : false;
}

export async function detectLocalClient(
  client: LocalClient,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): Promise<LocalClientDetection> {
  const installed = await executableOf(client, env).then(
    () => true,
    () => false,
  );
  const signedIn =
    client === 'codex' ? await codexSignedIn(env) : await claudeSignedIn(env, platform);
  return { installed, ...(signedIn === undefined ? {} : { signedIn }) };
}
