import { readFile, writeFile, mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { KernelPluginDefinition, KernelPluginRegistry } from '@topos/core';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { scaffoldWorkspace } from '@/commands/scaffold.js';
import { makeHome, type TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => home.cleanup()));
});
function definition(
  plans: unknown,
  owner = 'fixture-scaffold',
): KernelPluginDefinition<KernelPluginRegistry> {
  return {
    manifest: {
      id: owner,
      version: '1.0.0',
      entry: 'index.js',
      registers: {
        tools: [],
        experts: [],
        prompts: [],
        events: [],
        interceptors: [],
        commands: [],
        ui: [],
        control: ['workspace-scaffold'],
      },
    },
    activate(registry) {
      registry.addCapability({ id: owner, requires: [], envKey: 'TOPOS_FIXTURE' });
      registry.addControlMethod({
        name: 'workspace-scaffold',
        catalog: 'workspace-scaffold',
        run: () => plans,
      });
    },
  };
}
async function setup() {
  const home = makeHome();
  homes.push(home);
  const process = openProcess({ home: home.home, env: home.env() });
  const workspace = await openWorkspace(process, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  return {
    workspace,
    dispose() {
      workspace.dispose();
      process.dispose();
    },
  };
}
it('只写已贡献模板，保留用户内容且重复执行幂等', async () => {
  const scope = await setup();
  try {
    const definitions = [definition([{ path: 'fixtures/starter.md', contents: 'initial' }])];
    expect(await scaffoldWorkspace(scope.workspace, { definitions })).toEqual([
      'fixtures/starter.md',
    ]);
    const file = path.join(scope.workspace.scope.paths.dir, 'fixtures/starter.md');
    expect(await readFile(file, 'utf8')).toBe('initial');
    await writeFile(file, 'changed');
    expect(await scaffoldWorkspace(scope.workspace, { definitions })).toEqual([]);
    expect(await readFile(file, 'utf8')).toBe('changed');
    expect(await scaffoldWorkspace(scope.workspace, { definitions: [] })).toEqual([]);
  } finally {
    scope.dispose();
  }
});
it.each(['../outside.md', '/outside.md', 'nested/../../outside.md', 'nested\\outside.md'])(
  '拒绝越界模板路径 %s',
  async (file) => {
    const scope = await setup();
    try {
      await expect(
        scaffoldWorkspace(scope.workspace, {
          definitions: [definition([{ path: file, contents: 'bad' }])],
        }),
      ).rejects.toThrow();
    } finally {
      scope.dispose();
    }
  },
);
it('拒绝通过父目录软链写入工作区外', async () => {
  const scope = await setup();
  try {
    const outside = path.join(scope.workspace.process.home, 'outside');
    await mkdir(outside);
    await symlink(outside, path.join(scope.workspace.scope.paths.dir, 'linked'));
    await expect(
      scaffoldWorkspace(scope.workspace, {
        definitions: [definition([{ path: 'linked/escape.md', contents: 'bad' }])],
      }),
    ).rejects.toThrow();
    await expect(readFile(path.join(outside, 'escape.md'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  } finally {
    scope.dispose();
  }
});
it('损坏贡献不被转换为空目录，错误清理不妨碍随后再次激活', async () => {
  const scope = await setup();
  try {
    await expect(
      scaffoldWorkspace(scope.workspace, {
        definitions: [definition([{ path: 'missing-content' }])],
      }),
    ).rejects.toThrow();
    expect(await scaffoldWorkspace(scope.workspace, { definitions: [definition([])] })).toEqual([]);
  } finally {
    scope.dispose();
  }
});

it('禁用能力后模板消失；同内容可去重，不同内容在写入前拒绝', async () => {
  const scope = await setup();
  const plan = { path: 'fixtures/shared.md', contents: 'same' };
  try {
    expect(
      await scaffoldWorkspace(scope.workspace, {
        definitions: [definition([plan])],
        env: { TOPOS_FIXTURE: '0' },
      }),
    ).toEqual([]);
    await expect(
      readFile(path.join(scope.workspace.scope.paths.dir, plan.path)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(
      scaffoldWorkspace(scope.workspace, {
        definitions: [
          definition([plan]),
          definition([{ ...plan, contents: 'other' }], 'fixture-other'),
        ],
      }),
    ).rejects.toThrow();
    await expect(
      readFile(path.join(scope.workspace.scope.paths.dir, plan.path)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    expect(
      await scaffoldWorkspace(scope.workspace, {
        definitions: [definition([plan]), definition([plan], 'fixture-other')],
      }),
    ).toEqual([plan.path]);
  } finally {
    scope.dispose();
  }
});
