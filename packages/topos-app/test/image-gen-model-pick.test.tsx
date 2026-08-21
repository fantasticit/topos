/**
 * 生图模型**由用户主动指定**，与「设为视觉模型」并列的第二格。
 *
 * 为什么不共用视觉那一格：「能识图的模型一般也能生图」不成立——Claude 全系不生图；
 * GPT-4o 看得了图，生图要 `gpt-image-1` 走另一个端点。共用一格的后果很具体：
 * 设置页显示「已配置」，第一次生图返回 404。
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
    id: 'draw-1',
    displayName: '生图模型',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'gpt-image-1',
    apiKeySet: true,
    fillUsage: [],
  },
];

describe('指定生图模型', () => {
  it('每个档案旁边都有入口', () => {
    render(<ModelCenter models={MODELS} onPickImageGen={() => undefined} />);

    expect(document.querySelectorAll('[data-model-image-gen]')).toHaveLength(2);
  });

  it('当前那个标得出来', () => {
    render(<ModelCenter models={MODELS} imageGenId="draw-1" onPickImageGen={() => undefined} />);

    expect(
      document
        .querySelector('[data-model-image-gen="draw-1"]')
        ?.getAttribute('data-image-gen-current'),
    ).toBe('true');
    expect(
      document
        .querySelector('[data-model-image-gen="chat-1"]')
        ?.getAttribute('data-image-gen-current'),
    ).toBe('false');
  });

  it('点当前那个就是取消——否则用户没有回头路', async () => {
    const picked: Array<string | null> = [];
    render(
      <ModelCenter models={MODELS} imageGenId="draw-1" onPickImageGen={(id) => picked.push(id)} />,
    );

    fireEvent.click(document.querySelector('[data-model-image-gen="draw-1"]') as Element);

    await waitFor(() => {
      expect(picked).toEqual([null]);
    });
  });

  it('宿主没给这条能力就不摆入口', () => {
    render(<ModelCenter models={MODELS} onPickVision={() => undefined} />);

    expect(document.querySelector('[data-model-image-gen]')).toBeNull();
  });

  /**
   * **两格互不干扰。** 共用一个 `data-` 标记或一个回调的话，点「设为生图」会顺手把
   * 视觉那格也标上，而两次外发的账单是分开的——用户以为自己只点了一件事。
   */
  it('点生图那一格不会同时发出指定视觉的意思', async () => {
    const vision: Array<string | null> = [];
    const drawing: Array<string | null> = [];
    render(
      <ModelCenter
        models={MODELS}
        onPickVision={(id) => vision.push(id)}
        onPickImageGen={(id) => drawing.push(id)}
      />,
    );

    fireEvent.click(document.querySelector('[data-model-image-gen="draw-1"]') as Element);

    await waitFor(() => {
      expect(drawing).toEqual(['draw-1']);
    });
    expect(vision).toEqual([]);
  });
});

describe('接线：设置页把它接到宿主上', () => {
  it('点「设为生图」发出 model.set-image-gen，指定后界面标得出来', async () => {
    const { App } = await import('@/App.js');
    const { initialState } = await import('@/app-state.js');
    const { createFakeHost } = await import('./fake-host.js');

    const host = createFakeHost();
    const original = host.call.bind(host);
    let imageGenId: string | null = null;
    host.call = async (method, params) => {
      // **自己登记**：`host.calls` 是原实现在推，覆盖之后不推就等于这些调用没发生过。
      host.calls.push({ method, ...(params === undefined ? {} : { params }) });
      if (method === 'workspace.list') {
        return [{ id: 'main', name: 'main' }];
      }
      if (method === 'model.list') {
        return { currentId: 'chat-1', profiles: MODELS };
      }
      if (method === 'model.image-gen') {
        return { imageGenId };
      }
      if (method === 'model.set-image-gen') {
        imageGenId = (params as { profileId?: string }).profileId ?? null;
        return { imageGenId };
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
      expect(document.querySelector('[data-model-image-gen="draw-1"]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-model-image-gen="draw-1"]') as Element);

    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'model.set-image-gen')).toBe(true);
    });
    expect(
      host.calls.find((entry) => entry.method === 'model.set-image-gen')?.params?.profileId,
    ).toBe('draw-1');
    // 指定完要立刻标出来：不刷新的话用户会以为"点了没反应"，再点一次正好取消掉。
    await waitFor(() => {
      expect(
        document
          .querySelector('[data-model-image-gen="draw-1"]')
          ?.getAttribute('data-image-gen-current'),
      ).toBe('true');
    });
  });
});
