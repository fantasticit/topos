import { mkdtemp, mkdir, copyFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { codeControl } from '@/control.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
it('仅使用本机已安装服务完成代码查询，并回收执行附件', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-language-'));
  homes.push(home);
  const installed = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
  const lib = path.join(home, 'node_modules/typescript/lib');
  await mkdir(lib, { recursive: true });
  for (const file of ['tsserver.js', '_tsserver.js', 'typescript.js']) {
    await copyFile(path.join(installed, 'lib', file), path.join(lib, file));
  }
  await writeFile(path.join(home, 'main.ts'), 'const answer = 42;\n');
  let closed = 0;
  const context = {
    home,
    userId: 'local',
    runtime: createProcessContext({ home: path.join(home, 'data') }),
    workspace: { rootOf: async () => home },
    processTasks: {
      open: async () => ({
        close: async () => {
          closed += 1;
        },
        processes: {
          workspaceCwd: { kind: 'workspace' },
          launch: async (p: { args: string[]; stdout(b: Uint8Array): void }) => {
            const child = spawn(process.execPath, p.args, { cwd: home });
            child.stdout.on('data', p.stdout);
            const exited = new Promise<{ code: number | null }>((resolve) =>
              child.on('close', (code) => resolve({ code })),
            );
            return {
              exited,
              write: async (text: string) => {
                child.stdin.write(text);
              },
              end() {},
              stop: async () => {
                child.kill();
                await exited;
              },
            };
          },
        },
      }),
    },
  } as never;
  await codeControl.handle(context, 'code-intelligence.configure', {
    workspaceId: 'w',
    enabled: true,
    expectedRevision: 0,
  });
  expect(
    await codeControl.handle(context, 'code-intelligence.probe', { workspaceId: 'w' }),
  ).toMatchObject({ document: { revision: 1, value: { enabled: true } } });
  const result = (await codeControl.handle(context, 'code-intelligence.quick-info', {
    workspaceId: 'w',
    path: 'main.ts',
    line: 1,
    offset: 8,
  })) as { kind: string };
  expect(result.kind).toBe('const');
  expect(closed).toBe(1);
});
