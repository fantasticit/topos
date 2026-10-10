/**
 * 外部 Agent 对话纵切（硬切 C3a 自宿主包迁入）：产出文件经插件间调用进真实资料库。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { ToposHost } from '../fixtures/external-test-host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { artifactLibraryFor } from '@topos/plugin-artifact';
import { mixedSupervisor } from '../fixtures/external-conversation-fixture.js';

import { externalWithArtifactContributions } from '../fixtures/artifact-host.js';
import { upsertExternalProfile } from '@topos/plugin-external-agent';

it('无主模型时在当前对话@Gemini、跨Agent共享历史、恢复同一CLI会话并经资料库插件交付文件', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-gemini-wire-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), false, undefined, undefined, {
    name: 'proof.txt',
    content: 'PROOF',
  });
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: fixture.supervisor,
    pluginContributions: await externalWithArtifactContributions(),
  });
  try {
    await upsertExternalProfile(host.process.docs, {
      id: 'gemini',
      name: 'Gemini CLI',
      provider: 'gemini',
      command: 'gemini',
      enabled: true,
    });
    await host.createWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    for (const [agent, text] of [
      ['codex', 'FIRST'],
      ['gemini', 'CHECK'],
      ['gemini', 'CONTINUE'],
    ]) {
      await submitAndWait(host, `@agent{${agent}} ${text}`);
    }
    const tasks = await externalRuntimeFor(host).listTasks('parent', 'workspace');
    expect(tasks.map((task) => task.status)).toEqual(['completed', 'completed']);
    const gemini = tasks.find((task) => task.profile.provider === 'gemini')!;
    expect(gemini.providerSessionId).toBe('gemini-original');
    expect(gemini.turns).toHaveLength(2);
    expect(gemini.turns?.[1]?.usage).toMatchObject({
      inputTokens: 100,
      outputTokens: 9,
      cachedInputTokens: 50,
    });
    expect(fixture.prompts[1]).toContain('CODEX_REPLY');
    expect(fixture.prompts[2]).toContain('GEMINI_REPLY');
    expect((await host.listSessions('workspace')).map((session) => session.sessionId)).toEqual([
      'parent',
    ]);
    expect(
      (
        await artifactLibraryFor(await host.workspaceOf('workspace')).search({
          sessionId: 'parent',
        })
      ).length,
    ).toBeGreaterThan(0);
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

/** 等待实际状态通知，跨文件并发与磁盘耗时不属于此接线用例的性能断言。 */
async function submitAndWait(host: ToposHost, text: string): Promise<void> {
  let started = false;
  let finish!: () => void;
  const completed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const unlisten = host.onEnvelope((envelope) => {
    if (envelope.type !== 'status' || envelope.sessionId !== 'parent') {
      return;
    }
    if (envelope.phase === 'running' || envelope.phase === 'queued') {
      started = true;
    }
    if (started && envelope.phase === 'idle') {
      finish();
    }
  });
  try {
    await host.submit('parent', text, 'read-only');
    await completed;
    expect(host.sessions.require('parent').phase).toBe('idle');
  } finally {
    unlisten();
  }
}
