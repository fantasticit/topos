import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import {
  bindExternalSession,
  readExternalBinding,
  upsertExternalProfile,
} from '@topos/plugin-external-agent';
import { openProcess } from '@/commands/runtime-scopes.js';
import { createCliExternalRuntime } from '@/commands/external-runtime.js';
import { externalWireFixture } from '@test/fixtures/external-wire.js';

it('绑定发布后首次任务索引写失败，重建索引后能继续且不重放原指令', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-index-'));
  const fixture = await externalWireFixture(home);
  const context = openProcess({ home, homedir: home, env: process.env });
  const runtime = createCliExternalRuntime(context, 'local', process.env);
  const scope = { userId: 'local', workspaceId: 'default' };
  try {
    await runtime.ready;
    await upsertExternalProfile(context.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: process.execPath,
      enabled: true,
    });
    await bindExternalSession(context.docs, {
      ...scope,
      engine: 'external',
      agent: 'codex',
      project: fixture.project,
      sessionId: 'owner',
    });
    const write = context.docs.write.bind(context.docs);
    let injected = false;
    context.docs.write = async (key, text) => {
      if (!injected && key.includes('/tasks/')) {
        injected = true;
        throw new Error('一次性索引写入失败');
      }
      await write(key, text);
    };
    await expect(runtime.submit('owner', 'default', 'first', async () => true)).rejects.toThrow();
    const binding = await readExternalBinding(context.docs, 'owner', scope);
    expect(binding?.taskId).toBeDefined();
    await runtime.manager.recover();
    await writeFile(path.join(fixture.project, 'release'), '');
    const retried = await runtime.submit('owner', 'default', 'retry', async () => true);
    const result = await runtime.manager.wait(retried.id, 'owner');
    expect(result.status).toBe('completed');
    expect(retried.id).toBe(binding?.taskId);
    expect(
      (await runtime.manager.options.journal.read(result))
        .filter((row) => row.event.kind === 'input')
        .map((row) => row.event.text),
    ).toEqual(['retry']);
  } finally {
    await runtime.close();
    context.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 30000);
