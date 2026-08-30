import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createProcessContext,
  openWorkspaceContext,
  type PluginCliCommandContext,
} from '@topos/core';
import { expect, it } from 'vitest';
import { WORKFLOW_CLI_COMMAND } from '@/node/cli';

it('独立流程命令列出坏模板并诊断，原文可读且拒绝越界名称', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-workflow-cli-'));
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const out: string[] = [];
  const err: string[] = [];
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
      openProcess: async () => ({ process, userId: 'local', home, dispose() {} }),
      openWorkspace: async () => ({ process, workspace, userId: 'local', home, dispose() {} }),
    },
  };
  try {
    expect(await WORKFLOW_CLI_COMMAND.run({ ...context, argv: ['list'] })).toBe(0);
    out.length = 0;
    await process.docs.write(
      path.join(workspace.scope.paths.workflows, 'broken', 'WORKFLOW.md'),
      'invalid template',
    );
    await process.docs.write(
      path.join(workspace.scope.paths.workflows, 'ignored.txt'),
      'not a template',
    );
    expect(await WORKFLOW_CLI_COMMAND.run({ ...context, argv: ['list'] })).toBe(0);
    expect(out.splice(0)).toEqual(['broken']);
    expect(err.length).toBeGreaterThan(0);
    expect(await WORKFLOW_CLI_COMMAND.run({ ...context, argv: ['show', 'broken'] })).toBe(0);
    expect(out.splice(0)).toEqual(['invalid template']);
    expect(await WORKFLOW_CLI_COMMAND.run({ ...context, argv: ['show', '../escape'] })).toBe(2);
  } finally {
    workspace.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
