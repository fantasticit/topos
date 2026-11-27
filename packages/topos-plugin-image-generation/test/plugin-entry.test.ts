import {
  OWNER_BOUND_MODEL_TOOL_API,
  type OwnerBoundModelToolExtensionContribution,
  type PluginLifecycleContribution,
  type PluginPeerAccess,
  type PluginRegistrar,
} from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { IMAGE_DELIVERED_EVENT_TYPE, IMAGE_GENERATED_EVENT_TYPE } from '@/events.js';
import plugin, { IMAGE_DELIVERY_LIFECYCLE } from '@/plugin.js';
import { IMAGE_GENERATION_MODEL_SLOT } from '@/runtime.js';
import { IMAGE_GENERATION_TOOL_NAME } from '@/types.js';

import { makeWorkspace, pngBytes, type Workspace } from './support/context.js';

describe('图像生成插件入口', () => {
  it('注册清单声明的生命周期与图像生成工具', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['lifecycle', IMAGE_DELIVERY_LIFECYCLE],
      ['event', IMAGE_GENERATED_EVENT_TYPE],
      ['event', IMAGE_DELIVERED_EVENT_TYPE],
      ['tool', IMAGE_GENERATION_TOOL_NAME],
      ['tool', 'image_edit'],
      ['control', 'image-edit.readiness'],
      ['control', 'image-edit.start'],
      ['control', 'image-edit.cancel'],
      ['surface', 'image-editor'],
    ]);
    // 声明过的事件必须有回放条目，否则平台在物化时拒绝整份贡献。
    for (const call of register.mock.calls.filter(([kind]) => kind === 'event')) {
      expect(typeof (call[2] as { replayEntry?: unknown }).replayEntry).toBe('function');
    }
    const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
      toposPlugin: { declares: { lifecycles: readonly { id: string }[] } };
    };
    expect(manifest.toposPlugin.declares.lifecycles).toEqual([{ id: IMAGE_DELIVERY_LIFECYCLE }]);
    expect(register.mock.calls[3]?.[2]).toMatchObject({
      api: OWNER_BOUND_MODEL_TOOL_API,
      slot: IMAGE_GENERATION_MODEL_SLOT.key,
    });
  });
});

describe('用户作用域签发的对等调用端口接到工具上', () => {
  const BINDING = {
    profile: {
      id: 'image-model',
      channelId: 'channel-1',
      displayName: 'Image model',
      baseUrl: 'http://127.0.0.1:4010/v1',
      remoteModelId: 'image-model',
      auth: 'bearer',
      purpose: 'image-generation',
      fillUsage: [],
      inputModalities: ['text'],
      outputModalities: ['image'],
      defaults: { purpose: 'image-generation' },
    },
    apiKey: 'secret',
  } as const;

  async function activated() {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    const lifecycle = register.mock.calls[0]?.[2] as PluginLifecycleContribution;
    const tool = register.mock.calls.find(
      ([kind]) => kind === 'tool',
    )?.[2] as OwnerBoundModelToolExtensionContribution;
    return { lifecycle, tool };
  }

  function runOf(userId: string) {
    return {
      runId: 'r1',
      signal: new AbortController().signal,
      session: {
        sessionId: 's1',
        workspace: { userId, workspaceId: 'w1' },
        log: { append: async () => ({}) },
      },
    };
  }

  afterEach(() => {
    workspace?.cleanup();
    workspace = undefined;
    vi.unstubAllGlobals();
  });

  let workspace: Workspace | undefined;

  it('打开过的用户作用域的端口用于交付；关闭后不再交付', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ data: [{ b64_json: Buffer.from(pngBytes(4)).toString('base64') }] }),
          ),
      ),
    );
    const calls: { target: string; method: string; params: unknown }[] = [];
    const peers: PluginPeerAccess = {
      async call<T>(target: string, method: string, params?: Readonly<Record<string, unknown>>) {
        calls.push({ target, method, params });
        return { id: 'a1', frames: [] } as T;
      },
    };
    const { lifecycle, tool } = await activated();
    const opened = await lifecycle.openUser?.({
      scope: { assertActive: () => ({ id: 'u1' }) },
      peers,
    } as never);
    const generate = (): Promise<unknown> => {
      const [made] = tool.create(BINDING as never)({ config: {}, run: runOf('u1') } as never);
      workspace = workspace ?? makeWorkspace();
      return made!.execute({ prompt: '一只橘猫', path: 'out/cat.png' }, workspace.context);
    };

    await generate();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'library.publish-file',
      params: { workspaceId: 'w1', sessionId: 's1', runId: 'r1', name: 'cat.png' },
    });

    await opened?.close();
    await generate();
    expect(calls).toHaveLength(1);
  });
});
