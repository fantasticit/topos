import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const workspaceLifecycle = vi.hoisted(() => ({ opens: 0, closes: 0, failOpen: false }));

vi.mock('@topos/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@topos/core')>();
  return {
    ...actual,
    async openWorkspaceContext(...args: Parameters<typeof actual.openWorkspaceContext>) {
      workspaceLifecycle.opens += 1;
      if (workspaceLifecycle.failOpen) {
        throw new Error('open-failed');
      }
      const workspace = await actual.openWorkspaceContext(...args);
      return {
        ...workspace,
        dispose() {
          workspaceLifecycle.closes += 1;
          workspace.dispose();
        },
      };
    },
  };
});

import { createTextExcerptProvider } from '@topos/core';
import type { PluginCliCommandContext } from '@topos/plugin-node-api';

import { artifactCliCommand, libraryCliCommand, parseArtifactCommand } from '@/node/cli-command.js';
import { artifactLibraryFor } from '@/runtime.js';

// 用例自己的搭建走**未被计数的真实模块**：上面的 mock 只数被测命令开关了几次工作区。
const { createProcessContext, openWorkspaceContext } =
  await vi.importActual<typeof import('@topos/core')>('@topos/core');

const homes: string[] = [];

afterEach(async () => {
  workspaceLifecycle.opens = 0;
  workspaceLifecycle.closes = 0;
  workspaceLifecycle.failOpen = false;
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function fixture(workspaceId = 'w1', withPreview = false) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-artifact-cli-'));
  homes.push(home);
  const runtime = createProcessContext({
    home,
    ...(withPreview ? { previewProviders: [createTextExcerptProvider()] } : {}),
  });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId });
  workspace.dispose();
  const out: string[] = [];
  const err: string[] = [];
  const context = (
    argv: readonly string[],
    io: PluginCliCommandContext['io'] = {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
  ): PluginCliCommandContext => ({
    argv,
    io,
    env: {},
    runtime,
    userId: 'u1',
    workspaceId,
    now: () => 1,
    isProcessAlive: () => false,
  });
  return { runtime, out, err, context };
}

async function publish(
  runtime: ReturnType<typeof createProcessContext>,
  workspaceId: string,
  name: string,
) {
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId });
  try {
    return await artifactLibraryFor(workspace).publish({
      name,
      content: new TextEncoder().encode(name),
      mediaType: 'text/plain',
      origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
    });
  } finally {
    workspace.dispose();
  }
}

describe('artifact 命令', () => {
  it('解析筛选与取回落点，非法参数在碰存储前拒绝', () => {
    expect(parseArtifactCommand(['list', '--run', 'r1', '--history'])).toMatchObject({
      input: { action: 'list', filter: { runId: 'r1', history: true } },
    });
    expect(parseArtifactCommand(['get', 'a1', '--out', 'dist'])).toEqual({
      input: { action: 'get', id: 'a1', out: 'dist' },
    });
    expect(parseArtifactCommand(['get'])).toHaveProperty('error');
  });

  it('实际 handler 对非法 argv 零工作区 I/O', async () => {
    const fixtureValue = await fixture();
    try {
      workspaceLifecycle.opens = 0;
      expect(await artifactCliCommand.execute(fixtureValue.context(['get']))).toBe(2);
      expect(workspaceLifecycle).toMatchObject({ opens: 0, closes: 0 });
    } finally {
      fixtureValue.runtime.dispose();
    }
  });

  it('list 四类筛选与 history 由 owner 解析并交给资料库', async () => {
    const fixtureValue = await fixture();
    try {
      await publish(fixtureValue.runtime, 'w1', 'a.md');
      const workspace = await openWorkspaceContext(fixtureValue.runtime, {
        userId: 'u1',
        workspaceId: 'w1',
      });
      try {
        const first = await artifactLibraryFor(workspace).publish({
          name: 'report.md',
          content: new TextEncoder().encode('v1'),
          labels: ['交付'],
          origin: { sessionId: 's1', runId: 'run-filter', via: 'publish' },
        });
        await artifactLibraryFor(workspace).publish({
          name: 'report.md',
          content: new TextEncoder().encode('v2'),
          labels: ['交付'],
          supersedes: first.id,
          origin: { sessionId: 's1', runId: 'run-filter', via: 'publish' },
        });
      } finally {
        workspace.dispose();
      }

      fixtureValue.out.length = 0;
      expect(
        await artifactCliCommand.execute(
          fixtureValue.context([
            'list',
            '--run',
            'run-filter',
            '--kind',
            'document',
            '--label',
            '交付',
            '--history',
          ]),
        ),
      ).toBe(0);
      expect(fixtureValue.out).toHaveLength(2);
      expect(fixtureValue.out.every((line) => line.includes('report.md'))).toBe(true);
    } finally {
      fixtureValue.runtime.dispose();
    }
  });

  it('show 使用预览接缝，get 保留嵌套名称与精确字节', async () => {
    const fixtureValue = await fixture('w1', true);
    try {
      const workspace = await openWorkspaceContext(fixtureValue.runtime, {
        userId: 'u1',
        workspaceId: 'w1',
      });
      const artifact = await artifactLibraryFor(workspace).publish({
        name: 'nested/report.md',
        content: new TextEncoder().encode('摘要正文'),
        mediaType: 'text/plain',
        origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
      });
      workspace.dispose();
      expect(await artifactCliCommand.execute(fixtureValue.context(['show', artifact.id]))).toBe(0);
      expect(fixtureValue.out).toContain('    摘要正文');

      expect(
        await artifactCliCommand.execute(
          fixtureValue.context(['get', artifact.id, '--out', homes[0] ?? '']),
        ),
      ).toBe(0);
      expect(await readFile(path.join(homes[0] ?? '', 'nested/report.md'), 'utf8')).toBe(
        '摘要正文',
      );
    } finally {
      fixtureValue.runtime.dispose();
    }
  });

  it('区分已清理墓碑与从未存在的标识', async () => {
    const fixtureValue = await fixture();
    try {
      const artifact = await publish(fixtureValue.runtime, 'w1', 'gone.md');
      const workspace = await openWorkspaceContext(fixtureValue.runtime, {
        userId: 'u1',
        workspaceId: 'w1',
      });
      await artifactLibraryFor(workspace).sweep({ now: Date.now() + 60 * 24 * 60 * 60 * 1000 });
      workspace.dispose();

      expect(await artifactCliCommand.execute(fixtureValue.context(['get', artifact.id]))).toBe(2);
      const cleaned = fixtureValue.err.at(-1) ?? '';
      expect(cleaned).toContain('已过期清理');

      fixtureValue.out.length = 0;
      expect(await artifactCliCommand.execute(fixtureValue.context(['show', artifact.id]))).toBe(0);
      expect(fixtureValue.out.join('\n')).toContain('gone.md');
      expect(fixtureValue.out.join('\n')).toContain('已过期清理');

      expect(await artifactCliCommand.execute(fixtureValue.context(['get', 'missing']))).toBe(2);
      expect(fixtureValue.err.at(-1)).toContain('不存在');
      expect(fixtureValue.err.at(-1)).not.toBe(cleaned);
    } finally {
      fixtureValue.runtime.dispose();
    }
  });

  it('list 只读取当前工作区，不泄露其他工作区的产物', async () => {
    const fixtureValue = await fixture();
    try {
      await publish(fixtureValue.runtime, 'w1', 'current.md');
      await publish(fixtureValue.runtime, 'w2', 'secret.md');
      expect(await artifactCliCommand.execute(fixtureValue.context(['list']))).toBe(0);
      expect(fixtureValue.out.join('\n')).toContain('current.md');
      expect(fixtureValue.out.join('\n')).not.toContain('secret.md');
    } finally {
      fixtureValue.runtime.dispose();
    }
  });

  it('命令只关闭自己打开的工作区，不关闭共享进程上下文', async () => {
    const fixtureValue = await fixture();
    try {
      expect(await artifactCliCommand.execute(fixtureValue.context(['list']))).toBe(0);
      expect(fixtureValue.runtime.disposed).toBe(false);
      expect(workspaceLifecycle).toMatchObject({ opens: 1, closes: 1 });
      expect(await fixtureValue.runtime.docs.list('users/u1/workspaces')).toBeInstanceOf(Array);
    } finally {
      fixtureValue.runtime.dispose();
    }
  });

  it('handler 抛错仍关闭工作区；打开失败不伪造关闭', async () => {
    const fixtureValue = await fixture();
    try {
      workspaceLifecycle.opens = 0;
      const throwingIo = {
        out: () => {
          throw new Error('output-failed');
        },
        err: vi.fn(),
      };
      expect(await artifactCliCommand.execute(fixtureValue.context(['list'], throwingIo))).toBe(2);
      expect(workspaceLifecycle).toMatchObject({ opens: 1, closes: 1 });

      workspaceLifecycle.opens = 0;
      workspaceLifecycle.closes = 0;
      workspaceLifecycle.failOpen = true;
      expect(await artifactCliCommand.execute(fixtureValue.context(['list']))).toBe(2);
      expect(workspaceLifecycle).toMatchObject({ opens: 1, closes: 0 });
      expect(fixtureValue.runtime.disposed).toBe(false);
    } finally {
      fixtureValue.runtime.dispose();
    }
  });

  it('缺失工作区不会被查询命令凭空创建', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-artifact-cli-missing-'));
    homes.push(home);
    const runtime = createProcessContext({ home });
    const err: string[] = [];
    try {
      const code = await artifactCliCommand.execute({
        argv: ['list'],
        io: { out: () => undefined, err: (line) => err.push(line) },
        env: {},
        runtime,
        userId: 'u1',
        workspaceId: 'missing',
        now: () => 1,
        isProcessAlive: () => false,
      });
      expect(code).toBe(2);
      expect(err).toHaveLength(1);
    } finally {
      runtime.dispose();
    }
  });
});

describe('library --all', () => {
  it('同名产物仍带各自工作区来源，且一次共享进程不由插件关闭', async () => {
    const fixtureValue = await fixture();
    try {
      await publish(fixtureValue.runtime, 'w1', 'same.md');
      await publish(fixtureValue.runtime, 'w2', 'same.md');

      expect(await libraryCliCommand.execute(fixtureValue.context(['--all']))).toBe(0);
      expect(fixtureValue.out).toEqual([
        expect.stringContaining('[w1]'),
        expect.stringContaining('[w2]'),
      ]);
      expect(fixtureValue.out.every((line) => line.includes('same.md'))).toBe(true);
      expect(workspaceLifecycle).toMatchObject({ opens: 0, closes: 0 });
    } finally {
      fixtureValue.runtime.dispose();
    }
  });

  it('检索收窄结果，空结果仍有明确输出', async () => {
    const fixtureValue = await fixture();
    try {
      await publish(fixtureValue.runtime, 'w1', 'quarterly.md');
      await publish(fixtureValue.runtime, 'w1', 'notes.txt');
      expect(await libraryCliCommand.execute(fixtureValue.context(['--search', 'quarter']))).toBe(
        0,
      );
      expect(fixtureValue.out.join('\n')).toContain('quarterly.md');
      expect(fixtureValue.out.join('\n')).not.toContain('notes.txt');

      fixtureValue.out.length = 0;
      expect(await libraryCliCommand.execute(fixtureValue.context(['--search', 'absent']))).toBe(0);
      expect(fixtureValue.out).toHaveLength(1);
    } finally {
      fixtureValue.runtime.dispose();
    }
  });
});
