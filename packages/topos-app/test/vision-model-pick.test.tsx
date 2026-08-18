/**
 * 视觉模型**由用户主动指定**：设置里每个模型档案旁边一个入口，点它就是"用这个看图"。
 *
 * 为什么不跟着主力模型走：看图是另一次外发——把哪张截图发给谁，是用户要点头的事。
 * 替他默认一个端点，等于替他同意了一次他没同意的外发。
 *
 * 判据是结构：入口在不在、当前那个标没标出来、点下去发出的是哪个 RPC。不断言文案。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ModelCenter } from '@/ModelCenter.js';
import type { ListedModel } from '@/live-state.js';

afterEach(() => {
  cleanup();
});

const MODELS: readonly ListedModel[] = [
  {
    id: 'chat-1',
    displayName: '主力模型',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen',
    apiKeySet: true,
    fillUsage: [],
  },
  {
    id: 'vl-1',
    displayName: '视觉模型',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen-vl',
    apiKeySet: true,
    fillUsage: [],
  },
];

describe('指定视觉模型', () => {
  it('每个档案旁边都有入口', () => {
    render(<ModelCenter models={MODELS} onPickVision={() => undefined} />);

    expect(document.querySelectorAll('[data-model-vision]')).toHaveLength(2);
  });

  it('当前那个标得出来', () => {
    render(<ModelCenter models={MODELS} visionId="vl-1" onPickVision={() => undefined} />);

    expect(
      document.querySelector('[data-model-vision="vl-1"]')?.getAttribute('data-vision-current'),
    ).toBe('true');
    expect(
      document.querySelector('[data-model-vision="chat-1"]')?.getAttribute('data-vision-current'),
    ).toBe('false');
  });

  it('点一个没被指定的，就是指定它', async () => {
    const picked: Array<string | null> = [];
    render(<ModelCenter models={MODELS} onPickVision={(id) => picked.push(id)} />);

    fireEvent.click(document.querySelector('[data-model-vision="vl-1"]') as Element);

    await waitFor(() => {
      expect(picked).toEqual(['vl-1']);
    });
  });

  it('点当前那个就是取消——否则用户没有回头路', async () => {
    const picked: Array<string | null> = [];
    render(<ModelCenter models={MODELS} visionId="vl-1" onPickVision={(id) => picked.push(id)} />);

    fireEvent.click(document.querySelector('[data-model-vision="vl-1"]') as Element);

    await waitFor(() => {
      expect(picked).toEqual([null]);
    });
  });

  it('宿主没给这条能力就不摆入口', () => {
    render(<ModelCenter models={MODELS} />);

    expect(document.querySelector('[data-model-vision]')).toBeNull();
  });
});

describe('接线：设置页把它接到宿主上', () => {
  it('点「设为视觉」发出 model.set-vision，指定后界面标得出来', async () => {
    const { App } = await import('@/App.js');
    const { initialState } = await import('@/app-state.js');
    const { createFakeHost } = await import('./fake-host.js');

    const host = createFakeHost();
    const original = host.call.bind(host);
    let visionId: string | null = null;
    host.call = async (method, params) => {
      // **自己登记**：`host.calls` 是原实现在推，覆盖之后不推就等于这些调用没发生过——
      // 断言据它判，会永远不成立（这条用例第一版就是这么写错的）。
      host.calls.push({ method, ...(params === undefined ? {} : { params }) });
      if (method === 'workspace.list') {
        return [{ id: 'main', name: 'main' }];
      }
      if (method === 'model.list') {
        return { currentId: 'chat-1', profiles: MODELS };
      }
      if (method === 'model.vision') {
        return { visionId };
      }
      if (method === 'model.set-vision') {
        visionId = (params as { profileId?: string }).profileId ?? null;
        return { visionId };
      }
      return original(method, params);
    };

    render(<App bridge={host} initial={{ ...initialState(), overlay: 'settings' }} />);

    // 设置页默认停在"外观"那一格：先切到模型，这一步本身也是接线的一部分。
    await waitFor(() => {
      expect(document.querySelector('[data-settings-pane="model"]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-settings-pane="model"]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-model-vision="vl-1"]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-model-vision="vl-1"]') as Element);

    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'model.set-vision')).toBe(true);
    });
    expect(host.calls.find((entry) => entry.method === 'model.set-vision')?.params?.profileId).toBe(
      'vl-1',
    );
    // 指定完要立刻标出来：不刷新的话用户会以为"点了没反应"，再点一次正好取消掉。
    await waitFor(() => {
      expect(
        document.querySelector('[data-model-vision="vl-1"]')?.getAttribute('data-vision-current'),
      ).toBe('true');
    });
  });
});
