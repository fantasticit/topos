import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createNodeAgentProfileSource } from '@/node/agent-profile-source.js';

const roots: string[] = [];

afterEach(async () => {
  const { rm } = await import('node:fs/promises');
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('工作区 Agent 档案来源', () => {
  it('原子保存后可列出和读取', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-agent-profiles-'));
    roots.push(root);
    const source = createNodeAgentProfileSource({ dir: root });

    await source.save({
      id: 'local-codex',
      displayName: 'Codex',
      description: '代码评审',
      instructions: '优先报告高风险问题。',
      expert: 'reviewer',
      tools: [],
      writable: true,
      runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
    });

    expect(await source.list()).toEqual(['local-codex']);
    expect((await source.load('local-codex'))?.runtime.kind).toBe('local-cli');
  });

  it('删除档案是幂等操作', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-agent-profiles-'));
    roots.push(root);
    const source = createNodeAgentProfileSource({ dir: root });
    await source.save({
      id: 'local-codex',
      displayName: 'Codex',
      description: '代码评审',
      instructions: '优先报告高风险问题。',
      expert: 'reviewer',
      tools: [],
      writable: false,
      runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
    });

    expect(await source.remove('local-codex')).toBe(true);
    expect(await source.remove('local-codex')).toBe(false);
    expect(await source.list()).toEqual([]);
  });
});
