/**
 * **接线检查：这四组能力真的从界面走到了宿主。**
 *
 * 本仓库出过一次「有实现、有用例、有导出，全仓零调用者」（`orphanJobsOf`）。
 * 组件级用例只证明"回调被调了"，证明不了那个回调被接在 `App` 上——这一档专门
 * 盯住最后一段线：真点下去，宿主那一端收到了对应的 JSON-RPC 方法。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

import { createFakeHost } from './fake-host.js';

afterEach(() => {
  cleanup();
});

type FakeHost = ReturnType<typeof createFakeHost>;

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

/**
 * 让假宿主对某几个方法给出想要的回答，其余照旧。
 *
 * **总是给一个工作区**：一个都没有时启动路径压根不会去装载工作区内容
 * （技能、资料库都不会拉），那样测的就不是接线了。
 */
function stub(host: FakeHost, rows: Readonly<Record<string, unknown>>): FakeHost {
  const answers: Record<string, unknown> = {
    'workspace.list': [{ id: 'main', name: 'main' }],
    ...rows,
  };
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    const reply = await original(method, params);
    return method in answers ? answers[method] : reply;
  };
  return host;
}

const CLEANED_ROW = {
  id: 'gone',
  name: '旧报告.md',
  kind: 'document',
  status: 'cleaned',
  bytes: 12,
  createdAt: 1,
  mediaType: 'text/markdown',
  sessionId: 's1',
};

const AUDIT = {
  manifest: {
    id: '@topos/demo',
    name: '演示插件',
    description: '试用',
    version: '1.0.0',
    capabilities: [],
    contributions: ['tool'],
    activation: ['session-start'],
    entry: 'dist/main.js',
  },
  policy: { mode: 'read-only', network: false, subprocess: false, askUser: false },
};

describe('四组能力接到了宿主上', () => {
  it('资料库切类型会再问一句 library.search-all，带着 kind', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'library.search-all': [CLEANED_ROW],
    });
    render(<App bridge={host} initial={{ ...initialState(), route: 'library' }} />);
    await waitUntil(() => document.querySelector('[data-host="up"]') !== null);
    await waitUntil(() => host.calls.some((one) => one.method === 'library.search-all'));

    await user.click(document.querySelector('[data-library-kind-filter] [role="combobox"]')!);
    await user.click(document.querySelector('[data-kind-option="image"]')!);
    await waitUntil(() =>
      host.calls.some(
        (one) =>
          one.method === 'library.search-all' &&
          one.params !== undefined &&
          one.params.kind === 'image',
      ),
    );

    expect(
      host.calls.filter(
        (one) => one.method === 'library.search-all' && one.params?.kind === 'image',
      ),
    ).toHaveLength(1);
  });

  it('点已清理的产物会问一句 library.explain', async () => {
    const user = userEvent.setup();
    // 资料库拉的是 `library.search-all`（`host-commands.ts`）。桩着已经不存在的
    // `library.search` 等于没桩：那一行永远出不来，这条接线用例只会以超时收场。
    const host = stub(createFakeHost(), { 'library.search-all': [CLEANED_ROW] });
    render(<App bridge={host} initial={{ ...initialState(), route: 'library' }} />);
    await waitUntil(() => document.querySelector('[data-library-id="gone"]') !== null);

    await user.click(document.querySelector('[data-library-id="gone"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'library.explain'));

    expect(host.calls.find((one) => one.method === 'library.explain')?.params?.id).toBe('gone');
  });

  it('侧栏点归档会问一句 session.archive', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
    });
    render(<App bridge={host} />);
    await waitUntil(() => document.querySelector('[data-archive-session="s1"]') !== null);

    await user.click(document.querySelector('[data-archive-session="s1"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'session.archive'));

    expect(host.calls.find((one) => one.method === 'session.archive')?.params?.sessionId).toBe(
      's1',
    );
  });

  it('插件页点启用先问审计，确认之后才问启用', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'plugin.list': [{ id: '@topos/demo', enabled: false }],
      'plugin.audit': AUDIT,
      'plugin.enable': { id: '@topos/demo', enabled: true },
    });
    render(<App bridge={host} initial={{ ...initialState(), route: 'connectors' }} />);
    // antd 的页签只渲染当前那一页：不切过去，插件那一栏根本不在 DOM 里。
    await user.click(screen.getByRole('tab', { name: '插件' }));
    await waitUntil(() => document.querySelector('[data-plugin-enable="@topos/demo"]') !== null);

    await user.click(document.querySelector('[data-plugin-enable="@topos/demo"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'plugin.audit'));
    const beforeConfirm = host.calls.some((one) => one.method === 'plugin.enable');
    await user.click(document.querySelector('[data-plugin-enable-confirm="@topos/demo"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'plugin.enable'));

    expect([
      beforeConfirm,
      host.calls.filter((one) => one.method === 'plugin.enable').length,
    ]).toEqual([false, 1]);
  });

  it('点一份技能会问一句 skill.read', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'skill.list': [{ name: 'research' }],
      'skill.read': { name: 'research', body: '# 技能' },
    });
    render(<App bridge={host} initial={{ ...initialState(), route: 'connectors' }} />);
    await user.click(screen.getByRole('tab', { name: '技能' }));
    await waitUntil(
      () =>
        document.querySelector('[data-connector-kind="skill"][data-asset-id="research"]') !== null,
    );

    await user.click(
      document.querySelector('[data-connector-kind="skill"][data-asset-id="research"]')!,
    );
    await waitUntil(() => host.calls.some((one) => one.method === 'skill.read'));

    expect(host.calls.find((one) => one.method === 'skill.read')?.params?.name).toBe('research');
  });

  it('编辑器里保存会问一句 skill.write，带着改后的正文', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'skill.list': [{ name: 'research' }],
      'skill.read': { name: 'research', body: '原正文' },
      'skill.write': { name: 'research' },
    });
    render(<App bridge={host} initial={{ ...initialState(), route: 'connectors' }} />);
    await user.click(screen.getByRole('tab', { name: '技能' }));
    await waitUntil(
      () =>
        document.querySelector('[data-connector-kind="skill"][data-asset-id="research"]') !== null,
    );

    await user.click(
      document.querySelector('[data-connector-kind="skill"][data-asset-id="research"]')!,
    );
    await waitUntil(() => document.querySelector('[data-asset-body]') !== null);
    await user.type(document.querySelector('[data-asset-body]')!, '改了');
    await user.click(document.querySelector('[data-asset-save="research"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'skill.write'));

    expect(host.calls.find((one) => one.method === 'skill.write')?.params?.body).toBe('原正文改了');
  });
});
