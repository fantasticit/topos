import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { CollaborationWorkspace } from '@/surface/collaboration/CollaborationWorkspace.js';

afterEach(cleanup);

it('冲突后保留用户草稿并显示重新载入入口', async () => {
  const calls: string[] = [];
  let conflict = false;
  const client = {
    async callControl(method: string) {
      calls.push(method);
      if (method === 'collab.status') {
        return { connected: true, url: 'http://127.0.0.1:8787' };
      }
      if (method === 'collab.pages') {
        return [{ id: 'page-1', title: '方案', version: 1 }];
      }
      if (method === 'collab.page') {
        return {
          id: 'page-1',
          title: '方案',
          version: conflict ? 2 : 1,
          files: { 'index.html': conflict ? '<h1>他人修改</h1>' : '<h1>旧稿</h1>' },
        };
      }
      if (method === 'collab.comments') {
        return [];
      }
      if (method === 'collab.members') {
        return [{ userId: 'user-1', email: 'owner@localhost', role: 'owner' }];
      }
      if (method === 'collab.commit') {
        conflict = true;
        throw new Error('页面已有新版本');
      }
      return [];
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开方案' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑 HTML' }));
  const editor = await screen.findByRole('textbox', { name: '页面 HTML' });
  fireEvent.change(editor, { target: { value: '<h1>我的草稿</h1>' } });
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '页面 HTML' })).toHaveProperty(
      'value',
      '<h1>我的草稿</h1>',
    ),
  );
  expect(calls).toContain('collab.commit');
  expect(screen.getByRole('button', { name: '重新载入当前版本' })).toBeTruthy();
  expect(await screen.findByRole('textbox', { name: '最新版本 2' })).toHaveProperty(
    'value',
    '<h1>他人修改</h1>',
  );
  fireEvent.click(screen.getByRole('button', { name: '以最新版本为基线继续编辑' }));
  expect(screen.getByRole('textbox', { name: '页面 HTML' })).toHaveProperty(
    'value',
    '<h1>我的草稿</h1>',
  );
});

it('收到远端新版本时保留本地修改并提示冲突', async () => {
  let push: ((message: { payload: unknown }) => void) | undefined;
  let pageReads = 0;
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages') {
        return [{ id: 'page-1', title: '方案', version: 1 }];
      }
      if (method === 'collab.page') {
        pageReads += 1;
        return {
          id: 'page-1',
          title: '方案',
          version: pageReads === 1 ? 1 : 2,
          role: 'editor',
          files: { 'index.html': '<h1>旧稿</h1>' },
        };
      }
      if (
        method === 'collab.members' ||
        method === 'collab.comments' ||
        method === 'collab.invitations'
      ) {
        return [];
      }
      return {};
    },
    subscribe(_topic: string, listener: (message: { payload: unknown }) => void) {
      push = listener;
      return () => undefined;
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开方案' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑 HTML' }));
  const editor = await screen.findByRole('textbox', { name: '页面 HTML' });
  fireEvent.change(editor, { target: { value: '<h1>我的草稿</h1>' } });
  push?.({ payload: { pageId: 'page-1', type: 'version', version: 2 } });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '重新载入当前版本' })).toBeTruthy(),
  );
  expect(screen.getByRole('textbox', { name: '页面 HTML' })).toHaveProperty(
    'value',
    '<h1>我的草稿</h1>',
  );
});

it('实时连接重建后列出绑定数据表并通知页面重新查询', async () => {
  const calls: string[] = [];
  let push: ((message: { payload: unknown }) => void) | undefined;
  const client = {
    async callControl(method: string) {
      calls.push(method);
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages') {
        return [{ id: 'page-1', title: '方案', version: 1 }];
      }
      if (method === 'collab.page') {
        return {
          id: 'page-1',
          title: '方案',
          version: 1,
          role: 'owner',
          files: { 'index.html': '<main>页面</main>' },
        };
      }
      if (method === 'collab.table.list') {
        return [{ id: 'table-1' }];
      }
      return [];
    },
    subscribe(_topic: string, listener: (message: { payload: unknown }) => void) {
      push = listener;
      return () => undefined;
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开方案' }));
  await waitFor(() => expect(push).toBeDefined());
  push?.({ payload: { pageId: 'page-1', type: 'resync' } });
  await waitFor(() => expect(calls).toContain('collab.table.list'));
});

it('所有者能查看冻结的已发布版本，并显式发布当前已提交版本', async () => {
  const calls: Array<{ method: string; params: unknown }> = [];
  const client = {
    async callControl(method: string, params?: unknown) {
      calls.push({ method, params });
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages') {
        return [{ id: 'page-1', title: '方案', version: 2 }];
      }
      if (method === 'collab.page') {
        return {
          id: 'page-1',
          title: '方案',
          version: 2,
          role: 'owner',
          files: { 'index.html': '<main>草稿</main>' },
        };
      }
      if (method === 'collab.publications') {
        return [{ version: 1 }];
      }
      if (method === 'collab.published') {
        return {
          id: 'page-1',
          title: '方案',
          version: 1,
          files: { 'index.html': '<main>已发布</main>' },
        };
      }
      if (method === 'collab.publish') {
        return { version: 2 };
      }
      return [];
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开方案' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看已发布版本 1' }));
  await waitFor(() =>
    expect(screen.getByTitle('页面预览').getAttribute('srcdoc')).toContain('已发布'),
  );
  fireEvent.click(screen.getByRole('button', { name: '发布当前版本' }));
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: 'collab.publish',
      params: { pageId: 'page-1', baseVersion: 2 },
    }),
  );
});

it('保存后采用服务端补入节点标识的权威版本，避免重复显示未保存修改', async () => {
  const initial = {
    id: 'page-1',
    title: '方案',
    version: 1,
    role: 'owner',
    files: { 'index.html': '<p>原文</p>' },
  };
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages') {
        return [{ id: 'page-1', title: '方案', version: 1 }];
      }
      if (method === 'collab.page') {
        return initial;
      }
      if (method === 'collab.commit') {
        return {
          ...initial,
          version: 2,
          files: { 'index.html': '<p data-topos-node-id="n1">修改</p>' },
        };
      }
      return [];
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开方案' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑 HTML' }));
  fireEvent.change(screen.getByRole('textbox', { name: '页面 HTML' }), {
    target: { value: '<p>修改</p>' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '页面 HTML' })).toHaveProperty(
      'value',
      '<p data-topos-node-id="n1">修改</p>',
    ),
  );
  expect(screen.getByRole('button', { name: '保存修改' })).toHaveProperty('disabled', true);
});

it('提交进行中继续输入时保留后续草稿', async () => {
  let finishCommit: ((value: unknown) => void) | undefined;
  const original = {
    id: 'page-1',
    title: '方案',
    version: 1,
    role: 'editor',
    files: { 'index.html': '<p>原文</p>' },
  };
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages') {
        return [original];
      }
      if (method === 'collab.page') {
        return original;
      }
      if (method === 'collab.commit') {
        return new Promise((resolve) => {
          finishCommit = resolve;
        });
      }
      return [];
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开方案' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑 HTML' }));
  const editor = await screen.findByRole('textbox', { name: '页面 HTML' });
  fireEvent.change(editor, { target: { value: '<p>提交内容</p>' } });
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  fireEvent.change(editor, { target: { value: '<p>后续草稿</p>' } });
  finishCommit?.({
    ...original,
    version: 2,
    files: { 'index.html': '<p data-topos-node-id="n1">提交内容</p>' },
  });
  await screen.findByText('已保存提交内容；后续草稿尚未保存。');
  expect(screen.getByRole('textbox', { name: '页面 HTML' })).toHaveProperty(
    'value',
    '<p>后续草稿</p>',
  );
  expect(screen.getByRole('button', { name: '保存修改' })).toHaveProperty('disabled', false);
});

it('自己的版本广播与迟到的读取不把已保存页面误判为冲突', async () => {
  const initial = {
    id: 'page-1',
    title: '方案',
    version: 1,
    role: 'editor',
    files: { 'index.html': '<p>原文</p>' },
  };
  const committed = {
    ...initial,
    version: 2,
    files: { 'index.html': '<p data-topos-node-id="n1">已保存</p>' },
  };
  let push: ((message: { payload: unknown }) => void) | undefined;
  let finishCommit: ((value: unknown) => void) | undefined;
  let finishRefresh: ((value: unknown) => void) | undefined;
  let reads = 0;
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages') {
        return [initial];
      }
      if (method === 'collab.page') {
        reads += 1;
        return reads === 1
          ? initial
          : new Promise((resolve) => {
              finishRefresh = resolve;
            });
      }
      if (method === 'collab.commit') {
        return new Promise((resolve) => {
          finishCommit = resolve;
        });
      }
      return [];
    },
    subscribe(_topic: string, listener: (message: { payload: unknown }) => void) {
      push = listener;
      return () => undefined;
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开方案' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑 HTML' }));
  await waitFor(() => expect(push).toBeDefined());
  fireEvent.change(screen.getByRole('textbox', { name: '页面 HTML' }), {
    target: { value: '<p>已保存</p>' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  push?.({ payload: { pageId: 'page-1', type: 'version', version: 2 } });
  await waitFor(() => expect(finishRefresh).toBeDefined());
  await act(async () => {
    finishCommit?.(committed);
  });
  await act(async () => {
    finishRefresh?.(committed);
  });
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: '页面 HTML' }), {
    target: { value: '<p>下一稿</p>' },
  });
  expect(screen.getByRole('button', { name: '保存修改' })).toHaveProperty('disabled', false);
});

it('网络保存失败后保留草稿并允许直接重试', async () => {
  const initial = {
    id: 'page-1',
    title: '方案',
    version: 1,
    role: 'editor',
    files: { 'index.html': '<p>原文</p>' },
  };
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages') {
        return [initial];
      }
      if (method === 'collab.page') {
        return initial;
      }
      if (method === 'collab.commit') {
        throw new Error('网络已断开');
      }
      return [];
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开方案' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑 HTML' }));
  fireEvent.change(screen.getByRole('textbox', { name: '页面 HTML' }), {
    target: { value: '<p>离线草稿</p>' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '保存修改' })).toHaveProperty('disabled', false),
  );
  expect(screen.getByRole('textbox', { name: '页面 HTML' })).toHaveProperty(
    'value',
    '<p>离线草稿</p>',
  );
  expect(screen.queryByRole('alert')).toBeNull();
});

it('成员事件附带新版本时不抬高未保存草稿的提交基线', async () => {
  const initial = {
    id: 'page-1',
    title: '方案',
    version: 1,
    role: 'editor',
    files: { 'index.html': '<p>原文</p>' },
  };
  let push: ((message: { payload: unknown }) => void) | undefined;
  let reads = 0;
  const client = {
    async callControl(method: string) {
      if (method === 'collab.status') {
        return { connected: true };
      }
      if (method === 'collab.pages') {
        return [initial];
      }
      if (method === 'collab.page') {
        reads += 1;
        return reads === 1
          ? initial
          : { ...initial, version: 2, files: { 'index.html': '<p>他人修改</p>' } };
      }
      return [];
    },
    subscribe(_topic: string, listener: (message: { payload: unknown }) => void) {
      push = listener;
      return () => undefined;
    },
  };
  render(<CollaborationWorkspace client={client} onBack={() => undefined} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开方案' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑 HTML' }));
  fireEvent.change(screen.getByRole('textbox', { name: '页面 HTML' }), {
    target: { value: '<p>我的草稿</p>' },
  });
  push?.({ payload: { pageId: 'page-1', type: 'membership' } });
  await screen.findByRole('alert');
  expect(screen.getByRole('textbox', { name: '页面 HTML' })).toHaveProperty(
    'value',
    '<p>我的草稿</p>',
  );
  expect(screen.getByRole('button', { name: '保存修改' })).toHaveProperty('disabled', true);
});
