import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

it('四件工具都声明完整展示 descriptor', async () => {
  const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
  const manifest = JSON.parse(text).toposPlugin as {
    readonly declares: {
      readonly tools: readonly {
        readonly id: string;
        readonly title?: string;
        readonly icon?: unknown;
        readonly presentation?: unknown;
      }[];
    };
  };

  expect(
    manifest.declares.tools.map((tool) => ({
      id: tool.id,
      complete:
        tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
    })),
  ).toEqual([
    { id: 'memory_write', complete: true },
    { id: 'memory_search', complete: true },
    { id: 'memory_update', complete: true },
    { id: 'memory_remove', complete: true },
  ]);
});

it('四件工具都对会话工具访问开放：不声明的话，由别的插件执行的会话里用不到记忆', async () => {
  const manifest = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8'))
    .toposPlugin as {
    readonly protocol: string;
    readonly declares: { readonly tools: readonly { id: string; sessionAccess?: unknown }[] };
  };

  expect(manifest.declares.tools.map((tool) => [tool.id, tool.sessionAccess])).toEqual([
    ['memory_write', true],
    ['memory_search', true],
    ['memory_update', true],
    ['memory_remove', true],
  ]);
  // 工具的会话访问标记自协议 1.16 起才认。
  const [major, minor] = manifest.protocol.split('.').map(Number);
  expect(major === 1 && minor! >= 16).toBe(true);
});

it('记忆把工作项执行器声明为可选依赖，缺席时仍可降级激活', async () => {
  const manifest = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8')) as {
    readonly toposPlugin: {
      readonly capability: {
        readonly dependencies: readonly unknown[];
        readonly requires: readonly string[];
      };
      readonly declares: {
        readonly controls: readonly string[];
        readonly consumedSlots: readonly { readonly id: string }[];
        readonly runs: readonly { readonly id: string }[];
      };
      readonly migration: {
        readonly legacySources: readonly {
          readonly id: string;
          readonly locator: string;
          readonly selectors: readonly string[];
        }[];
        readonly targets: readonly {
          readonly locator: string;
          readonly selectors: readonly string[];
        }[];
      };
    };
  };

  expect(manifest.toposPlugin.capability.dependencies).toEqual([
    { id: '@topos/plugin-work', range: '^0.0.1', required: false },
  ]);
  expect(manifest.toposPlugin.capability.requires).toEqual([]);
  expect(manifest.toposPlugin.declares.controls).toEqual([
    'memory.list',
    'memory.create',
    'memory.update',
    'memory.remove',
    'memory.history',
    'memory.search',
    'memory.proposals.list',
    'memory.proposals.accept',
    'memory.proposals.reject',
    'memory.settings.get',
    'memory.settings.update',
    'memory.instances.bind',
    'memory.instances.bound',
    'memory.instances.list',
    'memory.instances.create',
    'memory.instances.update',
    'memory.instances.remove',
    'memory.instances.background.get',
    'memory.instances.background.update',
  ]);
  expect(manifest.toposPlugin.migration.legacySources).toEqual(
    expect.arrayContaining([
      {
        id: 'legacy-memory-settings',
        locator: 'doc:config.json',
        selectors: ['/memoryProposals'],
        required: false,
      },
      {
        id: 'memory-owner-settings',
        locator: 'doc:plugin-settings/memory.json',
        selectors: [''],
        required: false,
      },
    ]),
  );
  expect(manifest.toposPlugin.migration.targets).toContainEqual({
    locator: 'doc:plugin-settings/memory.json',
    selectors: [''],
  });
  expect(manifest.toposPlugin.declares.consumedSlots).toEqual([
    { id: '@topos/plugin-work.executors' },
  ]);
  expect(manifest.toposPlugin.declares.runs).toEqual([{ id: 'memory-model-context' }]);
});
