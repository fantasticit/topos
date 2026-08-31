import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createProcessContext,
  openWorkspaceContext,
  type PluginCliCommandContext,
} from '@topos/core';
import { expect, it } from 'vitest';
import { ARTIFACT_CLI_COMMAND, LIBRARY_CLI_COMMAND } from '@/cli/index';
import { artifactLibraryFor } from '@/runtime';
import { runArtifactControl } from '@/control';

it('独立命令与控制面贯通发布快照、查询、详情、取回与跨空间资料库', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-artifact-cli-'));
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const out: string[] = [];
  const err: string[] = [];
  let disposed = 0;
  const context: PluginCliCommandContext = {
    argv: [],
    env: {},
    cwd: home,
    io: { out: (line) => out.push(line), err: (line) => err.push(line) },
    services: {
      now: () => 1,
      daemonHealth: () => ({
        state: 'running',
        reason: 'healthy',
        supervision: 'platform',
        pid: 1,
        lastScheduledEpochMs: 1,
      }),
      openProcess: async () => ({
        process,
        userId: 'local',
        home,
        dispose() {
          disposed++;
        },
      }),
      openWorkspace: async () => ({
        process,
        workspace,
        userId: 'local',
        home,
        dispose() {
          disposed++;
        },
      }),
    },
  };
  const command = (argv: readonly string[]) => ARTIFACT_CLI_COMMAND.run({ ...context, argv });
  try {
    expect(await command(['list'])).toBe(0);
    const artifact = await artifactLibraryFor(workspace).publish({
      content: new TextEncoder().encode('snapshot body'),
      name: 'snapshot.txt',
      labels: ['review'],
      origin: { sessionId: 'one', runId: 'run', via: 'publish' },
    });
    expect(
      await command([
        'list',
        '--run',
        'run',
        '--label',
        'review',
        '--kind',
        'document',
        '--history',
      ]),
    ).toBe(0);
    expect(await command(['show', artifact.id])).toBe(0);
    expect(out.join('\n')).toContain(artifact.id);
    expect(await command(['get', artifact.id, '-o', path.join(home, 'download')])).toBe(0);
    expect(await readFile(path.join(home, 'download', 'snapshot.txt'), 'utf8')).toBe(
      'snapshot body',
    );
    expect(await command(['show', 'missing'])).toBe(2);
    expect(await command(['get', 'missing'])).toBe(2);
    expect(await command(['no-such-action'])).toBe(2);
    for (const argv of [[], ['--search', 'snapshot'], ['--all'], ['--all', '--search', 'absent']]) {
      expect(await LIBRARY_CLI_COMMAND.run({ ...context, argv })).toBe(0);
    }
    expect(await LIBRARY_CLI_COMMAND.run({ ...context, argv: ['--unknown'] })).toBe(2);
    const control = {
      process,
      adapters: {
        host: {
          userId: 'local',
          selectedWorkspaceId: 'default',
          openWorkspace: async () => workspace,
        },
      },
    };
    expect(await runArtifactControl(control, 'explain', { id: artifact.id })).toMatchObject({
      lookup: { kind: 'available' },
    });
    await runArtifactControl(control, 'search', { text: 'snapshot' });
    await runArtifactControl(control, 'search-all', {});
    await expect(runArtifactControl(control, 'retrieve', { id: 'missing' })).rejects.toThrow();
    await expect(runArtifactControl(control, 'reveal', { id: artifact.id })).rejects.toThrow();
    expect(disposed).toBeGreaterThan(8);
  } finally {
    workspace.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
