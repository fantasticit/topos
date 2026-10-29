/**
 * **启动那一下不许闪引导页。**
 *
 * 用户实测：每次打开都会看见引导页闪一下再消失。
 *
 * 根因是判据本身：引导要不要出现，看的是"工作区 / 模型 / 称呼是不是空的"，而
 * **"还没问过宿主"与"问过了确实是空"在状态里长得一模一样**。`bootstrapHost` 逐项
 * 拉取的那几百毫秒里三样都是空；连接状态只有数据到齐后才变为 true。
 *
 * 判据因此不能只看"空不空"，还要看**首轮拉取有没有走完**。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { RpcError } from '@/platform/host/rpc-client.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

/** 一个把 `workspace.list` 一直挂着的宿主：模拟"连上了，数据还在路上"。 */
function stalledBridge(release: Promise<void>): HostBridge {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  return {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      if (method === 'workspace.list') {
        await release;
        return [{ id: 'ws1', name: 'ws1' }];
      }
      if (method === 'model.list') {
        return {
          channels: [
            {
              id: 'c1',
              displayName: '本地渠道',
              baseUrl: 'http://127.0.0.1:11434/v1',
              protocol: 'openai-compatible',
              auth: 'none',
              apiKeySet: false,
            },
          ],
          currentId: 'm1',
          profiles: [
            {
              id: 'm1',
              channelId: 'c1',
              channelDisplayName: '本地渠道',
              displayName: 'm1',
              remoteModelId: 'm1',
              purpose: 'chat',
              inputModalities: ['text'],
              outputModalities: ['text'],
              defaults: { purpose: 'chat' },
              references: ['默认对话模型'],
            },
          ],
        };
      }
      if (method === 'desktop.settings') {
        return { displayName: '老赵', workspaceId: 'ws1' };
      }
      return inner(method, params);
    },
  } as unknown as HostBridge;
}

describe('启动时的引导页', () => {
  it('连上了但首轮数据还没到——一个字都不许出现', async () => {
    let release = (): void => undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    render(<App initial={initialState()} bridge={stalledBridge(pending)} />);

    // 传输通道已经建立，工作区列表还挂着；界面仍处在首轮加载状态。
    expect(document.querySelector('[data-connected="true"]')).toBeNull();
    expect(document.querySelector('[data-onboarding]')).toBeNull();

    release();
    // 数据到齐之后照旧不出现（这台机器三样都有）——顺带证明上面那条不是因为整个界面没渲染。
    await waitFor(() => {
      expect(document.querySelector('[data-view]')).not.toBeNull();
      expect(document.querySelector('[data-connected="true"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-onboarding]')).toBeNull();
  });

  it('数据到齐后确实缺东西时，引导页照常出现——不许把它一并压掉', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    const bridge = {
      ...host,
      async call(method: string, params?: Record<string, unknown>) {
        if (method === 'workspace.list') {
          return [];
        }
        if (method === 'desktop.settings') {
          return { displayName: '老赵' };
        }
        return inner(method, params);
      },
    } as unknown as HostBridge;

    render(<App initial={initialState()} bridge={bridge} />);

    await waitFor(() => {
      expect(document.querySelector('[data-onboarding="workspace"]')).not.toBeNull();
    });
  });

  it('首次使用时目录读取被拒绝，引导卡片仍显示错误', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    const bridge = {
      ...host,
      async call(method: string, params?: Record<string, unknown>) {
        if (method === 'plugin.list') {
          throw new RpcError(-32000, '目录读取失败');
        }
        if (method === 'workspace.list') {
          return [];
        }
        if (method === 'model.list') {
          return {};
        }
        if (method === 'desktop.settings') {
          return {};
        }
        return inner(method, params);
      },
    } as unknown as HostBridge;

    render(<App initial={initialState()} bridge={bridge} />);

    await waitFor(() => {
      expect(document.querySelector('[data-onboarding]')).not.toBeNull();
    });
    expect(document.querySelector('[data-onboarding] [data-host-error]')).not.toBeNull();
  });
});
