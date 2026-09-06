/**
 * **接线：输入框那枚回形针到底通不通到宿主。**
 *
 * 判据落在**发出去的那条 RPC 上**：方法名、参数里是路径还是字节。挑选逻辑与上限
 * 判定各自都有用例（`pick-upload.test.ts` / `attachment-upload.test.ts`），而本仓
 * 反复出过「有实现、有用例、零调用者」的形态——中间少一根线的话，那些用例照样全绿，
 * 桌面端点下去仍旧悄悄走回 base64 那条，而那正是这次要修的东西。
 *
 * **单独一份文件**，与 `skill-install-wire.test.ts` 同一条理由：这两条要拉起整个
 * `App`（十几秒），混在组件用例里会把同一个 worker 里的其它用例挤过超时线。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
  delete window.__TOPOS_PICK_UPLOAD;
});

function pick(name: string, text: string): File {
  return new File([text], name, { type: 'text/plain' });
}

describe('接线：App 把上传接到宿主上', () => {
  it('点附件选文件，发出去的是 workspace.upload，插回来的是它给的路径', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    const answers: Record<string, unknown> = {
      'workspace.list': [{ id: 'main', name: 'main' }],
      'workspace.upload': { path: 'uploads/宿主起的名.txt' },
    };
    host.call = async (method, params) => {
      const reply = await original(method, params);
      return method in answers ? answers[method] : reply;
    };

    render(<App bridge={host} initial={initialState()} />);

    await waitFor(() => {
      expect(document.querySelector('[data-composer-attach-input]')).not.toBeNull();
    });
    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [pick('用户挑的.txt', '内容')] },
    });

    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'workspace.upload')).toBe(true);
    });
    const sent = host.calls.find((entry) => entry.method === 'workspace.upload');
    expect(sent?.params?.name).toBe('用户挑的.txt');

    // 插进去的是**宿主给的路径**，不是客户端拿文件名拼的。
    await waitFor(() => {
      expect(document.querySelector('[data-mention-id="uploads/宿主起的名.txt"]')).not.toBeNull();
    });
  });

  /**
   * 走路径那条**也得真的接到控制面上**。
   *
   * 本仓反复出过「有实现、有用例、零调用者」的形态：`pickUploadPaths` 与
   * `workspace.upload-path` 各自都有用例，中间少一根线的话，桌面端点下去仍旧
   * 悄悄走回 base64 那条——而那正是这次要修的东西。
   */
  it('桌面端点附件，发出去的是 workspace.upload-path，带的是路径不是字节', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    const answers: Record<string, unknown> = {
      'workspace.list': [{ id: 'main', name: 'main' }],
      'workspace.upload-path': { path: 'uploads/宿主起的名.pdf' },
    };
    host.call = async (method, params) => {
      const reply = await original(method, params);
      return method in answers ? answers[method] : reply;
    };
    window.__TOPOS_PICK_UPLOAD = async () => ['/Users/me/资料/报告.pdf'];

    render(<App bridge={host} initial={initialState()} />);

    await waitFor(() => {
      expect(document.querySelector('[data-composer-attach]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-composer-attach]') as Element);

    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'workspace.upload-path')).toBe(true);
    });
    const sent = host.calls.find((entry) => entry.method === 'workspace.upload-path');
    expect(sent?.params?.source).toBe('/Users/me/资料/报告.pdf');
    // 内容那条一次都没发生：这正是"卡死"那条路。
    expect(host.calls.some((entry) => entry.method === 'workspace.upload')).toBe(false);

    await waitFor(() => {
      expect(document.querySelector('[data-mention-id="uploads/宿主起的名.pdf"]')).not.toBeNull();
    });
  });
});
