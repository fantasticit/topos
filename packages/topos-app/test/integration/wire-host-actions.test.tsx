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

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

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
    /* 「智能体」那一屏由 `team` 这块能力点亮；不给这一行的话它整屏 `return null`。 */
    'capability.list': [
      {
        id: 'team',
        enabled: true,
        selfEnabled: true,
        requires: [],
        packageName: '@topos/plugin-team',
      },
    ],
    'session.list-all': rows['session.list'] ?? [],
    ...rows,
  };
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    const reply = await original(method, params);
    if (method === 'plugin.list') {
      return [
        {
          id: 'fixture-skill',
          controls: ['skill.list', 'skill.avatar', 'skill.read', 'skill.write', 'skill.remove'],
        },
      ];
    }
    if (method === 'plugin.call' && typeof params?.method === 'string') {
      const controlled = answers[params.method];
      if (controlled instanceof Error) {
        throw controlled;
      }
      return controlled ?? reply;
    }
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

describe('几组能力接到了宿主上', () => {
  it('对话产物侧边预览可以在文件管理器中打开所在位置', async () => {
    const user = userEvent.setup();
    const artifact = {
      id: 'report',
      name: '工作汇报.md',
      kind: 'document',
      status: 'available',
      bytes: 12,
      createdAt: 1,
      mediaType: 'text/markdown',
      sessionId: 's1',
      runId: 'run-1',
    };
    const host = stub(createFakeHost(), {
      'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
      'library.search-all': [artifact],
      'library.retrieve': { ...artifact, bytes: 'IyDlt6XkvZzmsYfmiqU=' },
    });
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1' }}
        transcript={{
          lastSeq: 1,
          seen: new Set<string>(),
          rows: [
            {
              id: 'done',
              kind: 'text',
              frozen: true,
              seq: 1,
              text: 'done',
              runId: 'run-1',
            },
          ],
        }}
      />,
    );
    await waitUntil(() => document.querySelector('[data-artifact-card="report"]') !== null);

    /*
     * 产物行本身现在就地展开内嵌预览（`InlineFilePreview.tsx`），侧边那一栏由行上
     * 那枚单独的入口打开——**下载与「在文件管理器中打开」只长在侧栏上**，这条守的
     * 正是后者那条接线，所以点的是那枚入口而不是整行。
     */
    await user.click(document.querySelector('[data-artifact-open="report"]')!);
    await waitUntil(() => document.querySelector('[data-preview-id="report"]') !== null);
    await user.click(
      document.querySelector('[data-preview-id="report"] [aria-label="打开文件位置"]')!,
    );
    await waitUntil(() => host.calls.some((one) => one.method === 'library.reveal'));

    expect(host.calls.find((one) => one.method === 'library.reveal')?.params).toEqual({
      id: 'report',
      workspaceId: 'main',
    });
  });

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

  it('归档当前任务后回到起始页，但不主动创建任务', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
    });
    render(<App bridge={host} />);
    await waitUntil(() => document.querySelector('[data-session="s1"]') !== null);
    await user.click(document.querySelector('[data-session="s1"]')!);
    await waitUntil(() => document.querySelector('[data-main="transcript"]') !== null);

    await user.click(document.querySelector('[data-archive-session="s1"]')!);
    await waitUntil(() => document.querySelector('[data-main="launchpad"]') !== null);

    expect(host.calls.some((one) => one.method === 'session.create')).toBe(false);
    expect(document.querySelector('[data-main]')?.getAttribute('data-session-id')).toBe('');
  });

  it('工作区菜单把重命名与确认后的移除接到宿主', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = stub(createFakeHost(), {});
    render(<App bridge={host} />);
    await waitUntil(() => document.querySelector('[data-sidebar-workspace-menu="main"]') !== null);

    await user.click(document.querySelector('[data-sidebar-workspace-menu="main"]')!);
    await user.click(document.querySelector('[data-workspace-action="rename"]')!);
    const input = document.querySelector('[data-workspace-rename-input]')!;
    await user.clear(input);
    await user.type(input, '产品研发');
    await user.click(document.querySelector('[data-workspace-rename-confirm]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'workspace.rename'));

    await user.click(document.querySelector('[data-sidebar-workspace-menu="main"]')!);
    await user.click(document.querySelector('[data-workspace-action="remove"]')!);
    expect(host.calls.some((one) => one.method === 'workspace.remove')).toBe(false);
    await user.click(document.querySelector('[data-workspace-remove-confirm]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'workspace.remove'));

    expect(host.calls.find((one) => one.method === 'workspace.rename')?.params).toEqual({
      workspaceId: 'main',
      name: '产品研发',
    });
    expect(host.calls.find((one) => one.method === 'workspace.remove')?.params).toEqual({
      workspaceId: 'main',
    });
  });

  it('点一份技能会经 plugin.call 请求 skill.read', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'skill.list': [{ name: 'research' }],
      'skill.read': { name: 'research', body: '# 技能' },
    });
    render(<App bridge={host} initial={{ ...initialState(), route: 'expert-skills' }} />);
    // 这一页按路由懒加载（`lazy-routes.tsx`），先等它出现。
    await user.click(await screen.findByRole('tab', { name: '技能' }));
    await waitUntil(() => document.querySelector('[data-skill-detail="research"]') !== null);

    await user.click(document.querySelector('[data-skill-detail="research"]')!);
    await waitUntil(() =>
      host.calls.some((one) => one.method === 'plugin.call' && one.params?.method === 'skill.read'),
    );

    expect(
      host.calls.find((one) => one.method === 'plugin.call' && one.params?.method === 'skill.read')
        ?.params?.params,
    ).toMatchObject({ name: 'research' });
  });

  it('确认删除用户技能会经 plugin.call 请求 skill.remove，并带当前工作区', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = stub(createFakeHost(), {
      'skill.list': [{ name: 'mapping', origin: 'user', removable: true }],
      'skill.remove': { name: 'mapping', origin: 'user', removed: true },
    });
    render(<App bridge={host} initial={{ ...initialState(), route: 'expert-skills' }} />);
    await waitUntil(() => document.querySelector('[data-asset-remove="mapping"]') !== null);

    await user.click(document.querySelector('[data-asset-remove="mapping"]')!);
    await user.click(document.querySelector('[data-asset-remove-confirm="mapping"]')!);
    await waitUntil(() =>
      host.calls.some(
        (one) => one.method === 'plugin.call' && one.params?.method === 'skill.remove',
      ),
    );

    expect(
      host.calls.find(
        (one) => one.method === 'plugin.call' && one.params?.method === 'skill.remove',
      )?.params?.params,
    ).toMatchObject({ name: 'mapping', workspaceId: 'main' });
  });

  it('删除一个技能后即使重读短暂失败，其余技能也不会被整表清空', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = stub(createFakeHost(), {
      'skill.list': [{ name: 'mapping', origin: 'user', removable: true }, { name: 'research' }],
      'skill.remove': { name: 'mapping', origin: 'user', removed: true },
    });
    const call = host.call.bind(host);
    let skillLists = 0;
    host.call = async (method, params) => {
      if (method === 'plugin.call' && params?.method === 'skill.list' && ++skillLists > 1) {
        throw new Error('watcher is refreshing');
      }
      return call(method, params);
    };
    render(<App bridge={host} initial={{ ...initialState(), route: 'expert-skills' }} />);
    await waitUntil(() => document.querySelector('[data-asset-remove="mapping"]') !== null);

    await user.click(document.querySelector('[data-asset-remove="mapping"]')!);
    await user.click(document.querySelector('[data-asset-remove-confirm="mapping"]')!);
    await waitUntil(() => document.querySelector('[data-asset-id="mapping"]') === null);

    expect(document.querySelector('[data-asset-id="research"]')).not.toBeNull();
  });

  it('确认删除第三方专家会问一句 summon.remove，并带专家类型', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = stub(createFakeHost(), {
      'summon.list': {
        experts: [
          {
            id: 'designer',
            kind: 'expert',
            lead: 'designer',
            members: [],
            skills: [],
            source: 'package',
            removable: true,
            providerId: 'designer-plugin',
          },
        ],
        teams: [],
      },
      'summon.remove': { id: 'designer', kind: 'expert', removed: true },
    });
    /*
     * 目录搬到了「智能体」页（`topos-agent-ia` 第 4 步），那一屏由 `team` 这块能力
     * 点亮，缺省停在「Agent」档——因此这里不再点任何页签，直接等卡片。
     */
    render(<App bridge={host} initial={{ ...initialState(), route: 'agent-collaboration' }} />);
    await waitUntil(() => document.querySelector('[data-summon-remove="designer"]') !== null);

    await user.click(document.querySelector('[data-summon-remove="designer"]')!);
    await user.click(document.querySelector('[data-summon-remove-confirm="designer"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'summon.remove'));

    expect(host.calls.find((one) => one.method === 'summon.remove')?.params).toMatchObject({
      id: 'designer',
      kind: 'expert',
      workspaceId: 'main',
    });
  });

  it('确认删除插件会问一句 plugin.kernel.remove', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = stub(createFakeHost(), {
      'plugin.kernel.list': {
        plugins: [
          {
            id: 'acme',
            root: '/plugins/acme',
            digest: `sha256:${'a'.repeat(64)}`,
            registers: {},
            state: 'unknown',
            loaded: false,
          },
        ],
        rejected: [],
      },
      'plugin.kernel.remove': {
        id: 'acme',
        removed: true,
        wasLoaded: false,
        restartRequired: false,
      },
    });
    render(<App bridge={host} initial={{ ...initialState(), route: 'connectors' }} />);
    await user.click(screen.getByRole('tab', { name: '插件' }));
    await waitUntil(() => document.querySelector('[data-kernel-remove="acme"]') !== null);

    await user.click(document.querySelector('[data-kernel-remove="acme"]')!);
    await user.click(document.querySelector('[data-kernel-remove-confirm="acme"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'plugin.kernel.remove'));

    expect(host.calls.find((one) => one.method === 'plugin.kernel.remove')?.params).toEqual({
      id: 'acme',
    });
  });

  it('编辑器里保存会经 plugin.call 请求 skill.write，带着改后的正文', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'skill.list': [{ name: 'research', origin: 'workspace', removable: true }],
      'skill.read': { name: 'research', body: '原正文' },
      'skill.write': { name: 'research' },
    });
    render(<App bridge={host} initial={{ ...initialState(), route: 'expert-skills' }} />);
    // 这一页按路由懒加载（`lazy-routes.tsx`），先等它出现。
    await user.click(await screen.findByRole('tab', { name: '技能' }));
    await waitUntil(() => document.querySelector('[data-skill-detail="research"]') !== null);

    await user.click(document.querySelector('[data-skill-detail="research"]')!);
    await waitUntil(() => document.querySelector('[data-asset-mode="source"]') !== null);
    await user.click(document.querySelector('[data-asset-mode="source"]')!);
    await waitUntil(
      () =>
        document.querySelector('[data-asset-body]')?.getAttribute('contenteditable') === 'true' &&
        document.activeElement?.getAttribute('data-asset-body') === 'true',
    );
    await user.keyboard('改了');
    await user.click(document.querySelector('[data-asset-save="research"]')!);
    await waitUntil(() =>
      host.calls.some(
        (one) => one.method === 'plugin.call' && one.params?.method === 'skill.write',
      ),
    );

    expect(
      host.calls.find((one) => one.method === 'plugin.call' && one.params?.method === 'skill.write')
        ?.params?.params,
    ).toMatchObject({ body: '原正文改了' });
  });
});

it('技能头像通过宿主加载，使用按钮进入新草稿并附上技能但不发送', async () => {
  const user = userEvent.setup();
  const avatar = { workspaceId: 'main', name: 'apple-notes', path: '_icon.png', revision: 'v1' };
  const host = stub(createFakeHost(), {
    'skill.list': [{ name: avatar.name, displayName: '备忘录', avatar }],
    'skill.avatar': { mediaType: 'image/png', bytes: 'aWNvbg==' },
    'session.create': { sessionId: 'new-skill-task', workspaceId: 'main', phase: 'idle' },
    'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
  });
  render(
    <App
      bridge={host}
      initial={{ ...initialState(), route: 'expert-skills', currentSessionId: 's1' }}
    />,
  );
  await user.click(screen.getByRole('tab', { name: '技能' }));
  await waitUntil(() => document.querySelector('[data-skill-avatar="image"] img') !== null);
  expect(
    host.calls.find((one) => one.method === 'plugin.call' && one.params?.method === 'skill.avatar')
      ?.params?.params,
  ).toEqual({ workspaceId: avatar.workspaceId, name: avatar.name, path: avatar.path });
  await user.click(document.querySelector('[data-use-skill="apple-notes"]')!);
  await waitUntil(
    () =>
      document.querySelector('[data-mention-kind="skill"][data-mention-id="apple-notes"]') !== null,
  );
  expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('launchpad');
  expect(document.querySelector('[data-main]')?.getAttribute('data-session-id')).toBe(
    'new-skill-task',
  );
  expect(host.calls.filter((one) => one.method === 'session.submit')).toEqual([]);
});
