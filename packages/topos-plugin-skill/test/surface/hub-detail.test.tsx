import { readFileSync } from 'node:fs';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { HubDetail } from '@/surface/HubDetail.js';
import type { LibraryCall } from '@/surface/library-client.js';

afterEach(cleanup);
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }),
});
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = Observer;
const computed = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => computed(element);
const item = {
  sourceId: 'source',
  slug: 'guide',
  owner: 'publisher',
  name: '方法',
  summary: '',
  version: '1',
  categories: [],
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function mount(mock: ReturnType<typeof vi.fn>) {
  return render(
    <HubDetail
      item={item}
      sourceName="来源"
      call={mock as LibraryCall}
      client={{ call: vi.fn() } as unknown as PluginSurfaceClient}
      scope="user"
      workspaceId="w"
      installed={undefined}
      onClose={vi.fn()}
      onChanged={vi.fn()}
    />,
  );
}
const preview = (version: string) => ({
  previewId: `preview-${version}`,
  body: '# 方法',
  catalog: { name: 'guide' },
  files: [{ path: 'SKILL.md', bytes: 8 }],
});
async function select(version: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '技能版本' }));
  fireEvent.click(
    await screen.findByText(version, { selector: '.ant-select-item-option-content' }),
  );
}
it('详情确定最新版本，切换后仅安装所选版本的已校验凭据', async () => {
  const pending = deferred<ReturnType<typeof preview>>();
  const mock = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'skill.hub.detail') {
      return { ...item, version: '2' };
    }
    if (method === 'skill.hub.versions') {
      return { versions: ['2', '1'] };
    }
    if (method === 'skill.hub.preview') {
      return params.version === '1' ? pending.promise : preview('2');
    }
    return {};
  });
  mount(mock);
  await waitFor(() =>
    expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  expect(mock).toHaveBeenCalledWith('skill.hub.preview', {
    sourceId: 'source',
    slug: 'guide',
    owner: 'publisher',
    version: '2',
  });
  await select('1');
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith('skill.hub.preview', {
      sourceId: 'source',
      slug: 'guide',
      owner: 'publisher',
      version: '1',
    }),
  );
  expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(true);
  await act(async () => {
    pending.resolve(preview('1'));
  });
  await waitFor(() =>
    expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(document.querySelector('[data-hub-install]')!);
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith('skill.hub.install', {
      previewId: 'preview-1',
      scope: 'user',
      workspaceId: 'w',
      name: 'guide',
      update: false,
    }),
  );
});
it('详情读取失败不下载或安装，重试成功才允许安装', async () => {
  let failed = true;
  const mock = vi.fn(async (method: string) => {
    if (method === 'skill.hub.detail') {
      if (failed) {
        throw new Error('连接中断');
      }
      return item;
    }
    if (method === 'skill.hub.versions') {
      return { versions: ['1'] };
    }
    return preview('1');
  });
  mount(mock);
  await screen.findByRole('alert');
  expect(mock.mock.calls.filter(([method]) => method === 'skill.hub.preview')).toHaveLength(0);
  expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(true);
  failed = false;
  fireEvent.click(document.querySelector('[data-hub-retry]')!);
  await waitFor(() =>
    expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  expect(mock.mock.calls.filter(([method]) => method === 'skill.hub.detail')).toHaveLength(2);
});
it('切换版本后迟到的预览不能覆盖当前安装凭据', async () => {
  const old = deferred<ReturnType<typeof preview>>();
  const mock = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'skill.hub.detail') {
      return item;
    }
    if (method === 'skill.hub.versions') {
      return { versions: ['1', '2'] };
    }
    if (method === 'skill.hub.preview') {
      return params.version === '2' ? old.promise : preview('1');
    }
    return {};
  });
  mount(mock);
  await waitFor(() =>
    expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  await select('2');
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(
      'skill.hub.preview',
      expect.objectContaining({ version: '2' }),
    ),
  );
  await select('1');
  await waitFor(() =>
    expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  await act(async () => {
    old.resolve(preview('2'));
  });
  fireEvent.click(screen.getByRole('button', { name: /^安\s*装$/ }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(
      'skill.hub.install',
      expect.objectContaining({ previewId: 'preview-1' }),
    ),
  );
});

it('版本列表读取失败仍可预览当前版本，重试恢复历史版本', async () => {
  let failed = true;
  const mock = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'skill.hub.detail') {
      return item;
    }
    if (method === 'skill.hub.versions') {
      if (failed) {
        throw new Error('连接中断');
      }
      return { versions: ['1', '2'] };
    }
    if (method === 'skill.hub.preview') {
      return preview(String(params.version));
    }
    return {};
  });
  mount(mock);
  await waitFor(() =>
    expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  failed = false;
  fireEvent.click(screen.getByRole('button', { name: '重试版本列表' }));
  await waitFor(() =>
    expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  await select('2');
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(
      'skill.hub.preview',
      expect.objectContaining({ version: '2' }),
    ),
  );
});
it('包预览失败不保留旧安装入口，重试读取同一版本', async () => {
  let failed = true;
  const mock = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'skill.hub.detail') {
      return item;
    }
    if (method === 'skill.hub.versions') {
      return { versions: ['1'] };
    }
    if (method === 'skill.hub.preview') {
      if (failed) {
        return { error: { code: 'NETWORK_FAILED', message: '连接中断' } };
      }
      return preview(String(params.version));
    }
    return {};
  });
  mount(mock);
  await screen.findByRole('alert');
  expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(true);
  failed = false;
  fireEvent.click(document.querySelector('[data-hub-retry]')!);
  await waitFor(() =>
    expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(document.querySelector('[data-hub-install]')!);
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(
      'skill.hub.install',
      expect.objectContaining({ previewId: 'preview-1' }),
    ),
  );
});

it('长说明与代码块位于可收缩容器，元数据不进入 Markdown 标题', async () => {
  const mock = vi.fn(async (method: string) => {
    if (method === 'skill.hub.detail') {
      return item;
    }
    if (method === 'skill.hub.versions') {
      return { versions: ['1'] };
    }
    return {
      ...preview('1'),
      body: `---\nname: guide\ndescription: "${'long'.repeat(
        120,
      )}"\nversion: "1"\n---\n# Guide\n\n\`\`\`sh\n${'command'.repeat(120)}\n\`\`\``,
    };
  });
  mount(mock);
  await waitFor(() =>
    expect((document.querySelector('[data-hub-install]') as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  const detail = document.querySelector('.skill-hub-detail')!;
  expect(detail.querySelector('article')).not.toBeNull();
  expect(detail.querySelector('.markdown-flow h2')).toBeNull();
  expect(detail.querySelector('pre')).not.toBeNull();
});

it('三段抽屉把版本留在页头，正文与文件留在中段，操作留在固定页脚', async () => {
  const mock = vi.fn(async (method: string) => {
    if (method === 'skill.hub.detail') {
      return item;
    }
    if (method === 'skill.hub.versions') {
      return { versions: ['1'] };
    }
    return preview('1');
  });
  mount(mock);
  await screen.findByRole('combobox', { name: '技能版本' });
  await waitFor(() => expect(document.querySelector('.skill-hub-preview')).not.toBeNull());
  const drawer = document.querySelector('.skill-hub-drawer')!;
  const header = drawer.querySelector('.ant-drawer-header')!;
  const body = drawer.querySelector('.ant-drawer-body')!;
  const footer = drawer.querySelector('.ant-drawer-footer')!;
  expect(header.contains(screen.getByRole('combobox', { name: '技能版本' }))).toBe(true);
  expect(body.querySelector('.skill-hub-preview')).not.toBeNull();
  expect(body.querySelector('.skill-hub-files')).not.toBeNull();
  expect(footer).not.toBeNull();
  expect(footer.querySelector('button[data-hub-install]')).not.toBeNull();
  expect(body.querySelector('button[data-hub-install]')).toBeNull();
  const sheet = document.createElement('style');
  sheet.textContent = readFileSync('src/surface/skill-hub.css', 'utf8');
  document.head.append(sheet);
  try {
    expect(getComputedStyle(body).overflow).toBe('auto');
    expect(getComputedStyle(body).minHeight).toBe('0');
    expect(getComputedStyle(footer).flex).toBe('0 0 auto');
    expect(getComputedStyle(body.querySelector('.skill-hub-files')!).overflow).not.toBe('auto');
  } finally {
    sheet.remove();
  }
});
