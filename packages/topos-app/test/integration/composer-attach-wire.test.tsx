/**
 * **接线：输入框那枚回形针到底通不通到宿主。**
 *
 * 判据落在**发出去的 RPC 上**：方法名、参数里是路径还是分块。挑选逻辑与分块
 * 判定各自都有用例（`pick-upload.test.ts` / `upload-commands.test.ts`），而本仓
 * 反复出过「有实现、有用例、零调用者」的形态——中间少一根线的话，那些用例照样全绿，
 * 桌面端点下去仍旧悄悄走回内容上传那条，而那正是这次要守住的边界。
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
  it('点附件选文件，分块发送内容，插回来的是宿主给的路径', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    const answers: Record<string, unknown> = {
      'workspace.list': [{ id: 'main', name: 'main' }],
      'workspace.upload.begin': { uploadId: 'u1' },
      'workspace.upload.append': { bytes: 6 },
      'workspace.upload.finish': { path: 'uploads/宿主起的名.png' },
      'workspace.browser.read': { mediaType: 'image/png', bytes: 'AQID', revision: '1' },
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
      expect(host.calls.some((entry) => entry.method === 'workspace.upload.finish')).toBe(true);
    });
    const sent = host.calls.find((entry) => entry.method === 'workspace.upload.begin');
    expect(sent?.params?.name).toBe('用户挑的.txt');
    const part = host.calls.find((entry) => entry.method === 'workspace.upload.append');
    expect(part?.params?.index).toBe(0);
    expect(part?.params?.bytes).toBeDefined();
    expect(host.calls.some((entry) => entry.method === 'workspace.upload')).toBe(false);

    // 插进去的是**宿主给的路径**，不是客户端拿文件名拼的。
    await waitFor(() => {
      const card = document.querySelector('[data-attachment-card="uploads/宿主起的名.png"]');
      expect(card?.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AQID');
    });
    expect(host.calls.find((entry) => entry.method === 'workspace.browser.read')?.params).toEqual({
      workspaceId: 'main',
      path: 'uploads/宿主起的名.png',
    });
  });

  /**
   * 走路径那条**也得真的接到控制面上**。
   *
   * 本仓反复出过「有实现、有用例、零调用者」的形态：`pickUploadPaths` 与
   * `workspace.upload-path` 各自都有用例，中间少一根线的话，桌面端点下去仍旧
   * 悄悄走回内容上传那条——而那正是这次要守住的边界。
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
    // 内容分块没有发生：系统对话框已交出可直接复制的本机路径。
    expect(host.calls.some((entry) => entry.method.startsWith('workspace.upload.'))).toBe(false);

    await waitFor(() => {
      expect(
        document.querySelector('[data-attachment-card="uploads/宿主起的名.pdf"]'),
      ).not.toBeNull();
    });
  });
});
