import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { record } from '../providers/shared.js';
import type { MessageBridge, MessageToolHandler } from '../message-tools.js';
import { openMessageBridge } from './message-bridge.js';

/** 临时配置仅叠加本轮服务器，不改写 CLI 的用户配置。 */
export async function openConfiguredMessageBridge(
  handler: MessageToolHandler,
  env: Readonly<Record<string, string>>,
): Promise<MessageBridge> {
  const bridge = await openMessageBridge(handler);
  let directory: string | undefined;
  try {
    directory = await mkdtemp(path.join(os.tmpdir(), 'topos-message-bridge-'));
    const claudeConfigPath = path.join(directory, 'claude.json');
    const geminiSettingsPath = path.join(directory, 'gemini.json');
    const headers = { Authorization: `Bearer ${bridge.token}` };
    await writeFile(
      claudeConfigPath,
      JSON.stringify({
        mcpServers: {
          topos_conversation: { type: 'http', url: bridge.url, headers },
        },
      }),
      { mode: 0o600 },
    );
    const defaults = await geminiDefaults(env);
    await writeFile(
      geminiSettingsPath,
      JSON.stringify({
        ...defaults,
        mcpServers: {
          ...record(defaults.mcpServers),
          topos_conversation: { httpUrl: bridge.url, headers },
        },
      }),
      { mode: 0o600 },
    );
    const ownedDirectory = directory;
    return {
      ...bridge,
      claudeConfigPath,
      geminiSettingsPath,
      async close() {
        try {
          await bridge.close();
        } finally {
          await rm(ownedDirectory, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await bridge.close();
    if (directory) {
      await rm(directory, { recursive: true, force: true });
    }
    throw error;
  }
}

async function geminiDefaults(env: Readonly<Record<string, string>>) {
  const systemPath = env.GEMINI_CLI_SYSTEM_SETTINGS_PATH ?? defaultGeminiSystemPath();
  const file =
    env.GEMINI_CLI_SYSTEM_DEFAULTS_PATH ??
    path.join(path.dirname(systemPath), 'system-defaults.json');
  try {
    return record(JSON.parse(await readFile(file, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }
    throw error;
  }
}

function defaultGeminiSystemPath(): string {
  if (process.platform === 'win32') {
    return 'C:\\ProgramData\\gemini-cli\\settings.json';
  }
  return process.platform === 'darwin'
    ? '/Library/Application Support/GeminiCli/settings.json'
    : '/etc/gemini-cli/settings.json';
}
