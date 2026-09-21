import { mkdtemp, writeFile, readFile, access, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { openConfiguredMessageBridge } from '@/node/message-bridge-config.js';

it('CLI 桥接配置只写临时文件，保留已有默认配置并在结束后删除', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'topos-bridge-config-test-'));
  const file = path.join(directory, 'defaults.json');
  const original = JSON.stringify({
    mcpServers: { existing: { command: 'existing-cli' } },
    tools: { approvalMode: 'default' },
  });
  await writeFile(file, original);
  const bridge = await openConfiguredMessageBridge(async () => ({}), {
    GEMINI_CLI_SYSTEM_DEFAULTS_PATH: file,
  });
  try {
    const settings = JSON.parse(await readFile(bridge.geminiSettingsPath!, 'utf8'));
    expect(settings.mcpServers.existing).toEqual({ command: 'existing-cli' });
    expect(settings.mcpServers.topos_conversation.httpUrl).toBe(bridge.url);
    expect(await readFile(file, 'utf8')).toBe(original);
  } finally {
    await bridge.close();
    await rm(directory, { recursive: true, force: true });
  }
  await expect(access(bridge.claudeConfigPath!)).rejects.toThrow();
  await expect(access(bridge.geminiSettingsPath!)).rejects.toThrow();
});
