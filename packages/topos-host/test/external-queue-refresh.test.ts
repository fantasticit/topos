import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it, vi } from 'vitest';
import { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';

it('attach刷新外部队列失败只写诊断，不覆盖运行中的会话相位', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-queue-refresh-'));
  const host = new ToposHost({ home, homedir: home });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('session', 'workspace');
    host.sessions.setPhase('session', 'running');
    const note = vi.spyOn(host.security, 'noteGovernance').mockResolvedValue(undefined);
    const read = host.process.docs.read.bind(host.process.docs);
    vi.spyOn(host.process.docs, 'read').mockImplementation(async (key) => {
      if (key.includes('topos.external-agent') && key.includes('/sessions/')) {
        throw new Error('QUEUE_READ_FAILED');
      }
      return read(key);
    });
    const envelopes: AgentEnvelope[] = [];
    const listener = (envelope: AgentEnvelope) => {
      envelopes.push(envelope);
    };
    host.onEnvelope(listener);
    host.attach(listener, 'session');
    await pollExternal(() => note.mock.calls.length).toBe(1);
    expect(host.sessions.get('session')?.phase).toBe('running');
    expect(
      envelopes
        .filter((envelope) => envelope.type === 'status')
        .every((envelope) => envelope.type === 'status' && envelope.phase === 'running'),
    ).toBe(true);
  } finally {
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
import { pollExternal } from '@test/external-poll.js';
