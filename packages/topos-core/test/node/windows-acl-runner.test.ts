import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface ParsedRunnerArgs {
  workspace: string;
  temp: string;
  mode: 'read-only' | 'workspace-write';
  writable: string[];
  command: string;
  args: string[];
}

interface RunnerModule {
  run(parsed: ParsedRunnerArgs, dependencies: Record<string, unknown>): Promise<number>;
}

const runnerUrl = pathToFileURL(
  path.resolve(import.meta.dirname, '../../assets/windows-acl-runner.mjs'),
).href;

let root = '';

beforeEach(() => {
  // 生产 runner 在独立进程设置临时目录；测试直接调用时必须恢复宿主进程环境。
  for (const key of ['TMPDIR', 'TMP', 'TEMP']) {
    vi.stubEnv(key, process.env[key]);
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  if (root !== '') {
    fs.rmSync(root, { recursive: true, force: true });
  }
  root = '';
});

async function runner(): Promise<RunnerModule> {
  return import(runnerUrl) as Promise<RunnerModule>;
}

function fixture(mode: ParsedRunnerArgs['mode'] = 'read-only'): ParsedRunnerArgs {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-acl-runner-'));
  const workspace = path.join(root, 'workspace');
  const temp = path.join(root, 'temp');
  const delivery = path.join(root, 'delivery');
  [workspace, temp, delivery].forEach((directory) => fs.mkdirSync(directory));
  return { workspace, temp, mode, writable: [delivery], command: 'powershell.exe', args: [] };
}

describe('Windows ACL 多目录 runner', () => {
  it('额外目录使用本次运行的可撤销 SID，不并入常驻工作区授权', async () => {
    const parsed = fixture('workspace-write');
    const grants: Array<{ sid: string; added: Array<[string, boolean | undefined]> }> = [];
    class FakeGrant {
      static create(sid: string): FakeGrant {
        const grant = new FakeGrant(sid);
        grants.push(grant);
        return grant;
      }

      readonly added: Array<[string, boolean | undefined]> = [];
      constructor(readonly sid: string) {}
      add(target: string, standing?: boolean): void {
        this.added.push([target, standing]);
      }
      dispose(): void {}
    }
    class FakeSandbox {
      async init(): Promise<void> {}
      spawn(): { wait(): Promise<{ exitCode: number }> } {
        return { wait: async () => ({ exitCode: 0 }) };
      }
      dispose(): void {}
    }

    await (
      await runner()
    ).run(parsed, {
      AclSandbox: FakeSandbox,
      AclWriteGrant: FakeGrant,
      workspaceWriteSid: () => 'workspace-sid',
      tempWriteSid: () => 'run-sid',
    });

    expect(grants[0]).toMatchObject({
      sid: 'workspace-sid',
      added: [[parsed.workspace, true]],
    });
    expect(grants[1]?.sid).toBe('run-sid');
    expect(grants[1]?.added).toContainEqual([parsed.writable[0], undefined]);
    expect(grants[1]?.added.some(([, standing]) => standing === true)).toBe(false);
  });

  it('所有清理动作独立执行，失败不覆盖载荷退出码', async () => {
    const parsed = fixture();
    const cleanupErrors: unknown[] = [];
    const dispose = vi.fn(() => {
      throw new Error('撤销失败');
    });
    const remove = vi.fn(() => {
      throw new Error('删除失败');
    });
    class FakeGrant {
      static create(): FakeGrant {
        return new FakeGrant();
      }
      add(): void {}
      dispose = dispose;
    }
    class FakeSandbox {
      async init(): Promise<void> {}
      spawn(): { wait(): Promise<{ exitCode: number }> } {
        return { wait: async () => ({ exitCode: 23 }) };
      }
      dispose = dispose;
    }

    const exitCode = await (
      await runner()
    ).run(parsed, {
      AclSandbox: FakeSandbox,
      AclWriteGrant: FakeGrant,
      tempWriteSid: () => 'run-sid',
      rmSync: remove,
      reportCleanup: (error: unknown) => cleanupErrors.push(error),
    });

    expect(exitCode).toBe(23);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledOnce();
    expect(cleanupErrors).toHaveLength(3);
  });
});
