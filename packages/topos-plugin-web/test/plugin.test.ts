/**
 * 插件入口与清单：注册了什么、清单声明了什么，两边必须是同一张表。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { OWNER_BOUND_MODEL_TOOL_API, type PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { WEB_FETCH_EVENT, WEB_SEARCH_EVENT, WEB_SEARCH_REQUEST_EVENT } from '@/events';
import plugin from '@/plugin';
import { WEB_RUN_CONTRIBUTION, WEB_SEARCH_MODEL_SLOT } from '@/runtime';
import { WEB_FETCH_TOOL_NAME, WEB_PLUGIN_ID, WEB_SEARCH_TOOL_NAME } from '@/types';

interface Manifest {
  readonly name: string;
  readonly toposPlugin: {
    readonly capability: {
      readonly key: string;
      readonly requires: readonly string[];
      readonly modelSlots: readonly {
        readonly key: string;
        readonly title: string;
        readonly optional?: boolean;
      }[];
    };
    readonly declares: {
      readonly tools: readonly { readonly id: string }[];
      readonly prompts: readonly unknown[];
      readonly events: readonly { readonly id: string }[];
      readonly runs: readonly { readonly id: string }[];
    };
  };
}

async function manifest(): Promise<Manifest> {
  return JSON.parse(
    await readFile(path.resolve(import.meta.dirname, '..', 'package.json'), 'utf8'),
  ) as Manifest;
}

async function registrations(): Promise<readonly unknown[][]> {
  const register = vi.fn();
  await plugin.activate({ register } as unknown as PluginRegistrar);
  return register.mock.calls;
}

describe('插件入口', () => {
  it('两件工具共用同一个 owner-bound 贡献，绑的是搜索槽', async () => {
    const calls = await registrations();
    const tools = calls.filter((call) => call[0] === 'tool');

    expect(tools.map((call) => call[1])).toEqual([WEB_FETCH_TOOL_NAME, WEB_SEARCH_TOOL_NAME]);
    expect(tools[0]?.[2]).toBe(tools[1]?.[2]);
    expect(tools[0]?.[2]).toMatchObject({
      api: OWNER_BOUND_MODEL_TOOL_API,
      slot: WEB_SEARCH_MODEL_SLOT.key,
    });
  });

  it('注册的工具、事件、运行贡献与清单声明逐项一致', async () => {
    const calls = await registrations();
    const { toposPlugin, name } = await manifest();
    const idsOf = (kind: string) => calls.filter((call) => call[0] === kind).map((call) => call[1]);

    expect(name).toBe(WEB_PLUGIN_ID);
    expect(idsOf('tool')).toEqual(toposPlugin.declares.tools.map((one) => one.id));
    expect(idsOf('event')).toEqual(toposPlugin.declares.events.map((one) => one.id));
    expect(idsOf('event')).toEqual([WEB_FETCH_EVENT, WEB_SEARCH_EVENT, WEB_SEARCH_REQUEST_EVENT]);
    expect(idsOf('run')).toEqual([WEB_RUN_CONTRIBUTION]);
    expect(toposPlugin.declares.runs.map((one) => one.id)).toEqual([WEB_RUN_CONTRIBUTION]);
    expect(idsOf('prompt')).toEqual([]);
  });

  it('清单的模型槽就是运行时那一格；能力块不依赖别的插件', async () => {
    const { toposPlugin } = await manifest();

    expect(toposPlugin.capability.key).toBe('web');
    expect(toposPlugin.capability.requires).toEqual([]);
    expect(toposPlugin.capability.modelSlots).toMatchObject([
      { key: WEB_SEARCH_MODEL_SLOT.key, title: WEB_SEARCH_MODEL_SLOT.label },
    ]);
  });
});
