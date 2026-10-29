/**
 * 通用 `@` 候选提供者（design §23.22）：来源取自运行中插件、条目归属由平台按被调来源标注、
 * 过期答复丢弃、调用一律显式带 owner。
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  dormantMentionSourcesOf,
  dormantMentionTextOf,
  matchingMentions,
  mentionHintOf,
  mentionSectionOf,
  mentionSourcesOf,
  useMentionCandidates,
  type MentionSource,
} from '@/features/mention-sources/index.js';

const SOURCE: MentionSource = {
  owner: '@fixture/a',
  id: 'people',
  title: '可点名的 Agent',
  hint: '可点名对象',
  list: 'people.list',
};

function row(
  id: string,
  state: string,
  sources: readonly unknown[] = [{ ...SOURCE, owner: undefined }],
) {
  return {
    id,
    state,
    capability: { title: `${id} 的标题` },
    mentionSources: sources as never,
  };
}

describe('目录里的来源', () => {
  it('将通用位置和头像读取声明从运行目录交给候选来源', () => {
    const source = {
      ...SOURCE,
      trigger: 'slash' as const,
      mentionKind: 'item',
      placement: 'leading' as const,
      imageRead: 'items.image',
    };
    expect(mentionSourcesOf([row('@fixture/a', 'active', [source])])[0]).toMatchObject({
      placement: 'leading',
      imageRead: 'items.image',
      owner: '@fixture/a',
    });
  });
  it('只取运行中插件，按 (owner, id) 排序；停用插件的来源只留标题给提示行', () => {
    const catalog = [
      row('@fixture/b', 'active'),
      row('@fixture/a', 'degraded'),
      row('@fixture/c', 'disabled'),
      row('@fixture/d', 'active', []),
    ];

    expect(mentionSourcesOf(catalog).map((one) => one.owner)).toEqual(['@fixture/a', '@fixture/b']);
    expect(dormantMentionSourcesOf(catalog)).toEqual([
      { owner: '@fixture/c', title: '@fixture/c 的标题', source: SOURCE.title },
    ]);
  });

  it('开关关着即停用：来源不再列出、改记为已停用；显示名为空时不回落到插件标识', () => {
    const catalog = [
      { ...row('@fixture/a', 'active'), capability: { title: ' ' } },
      row('@fixture/b', 'active'),
    ];
    const switches = [{ packageName: '@fixture/a', enabled: false }];

    expect(mentionSourcesOf(catalog, switches).map((one) => one.owner)).toEqual(['@fixture/b']);
    const [dormant] = dormantMentionSourcesOf(catalog, switches);
    expect(dormant).toEqual({ owner: '@fixture/a', source: SOURCE.title });
    expect(dormantMentionTextOf(dormant!)).not.toContain('@fixture/a');
    expect(
      dormantMentionTextOf({ owner: '@fixture/b', title: '合成插件', source: '合成来源' }),
    ).toContain('「合成插件」');
  });
});

describe('一份来源的答复', () => {
  it('图像读取引用只使用来源声明的方法和归属，参数保留给插件', () => {
    const source = {
      ...SOURCE,
      trigger: 'slash' as const,
      mentionKind: 'item',
      placement: 'leading' as const,
      imageRead: 'items.image',
    };
    const section = mentionSectionOf(
      {
        items: [
          {
            id: 'a',
            label: '甲',
            image: {
              read: 'foreign.read',
              params: { name: 'a', workspaceId: 'w1' },
              revision: 'r1',
            },
          },
        ],
      },
      source,
    );
    expect(section.placement).toBe('leading');
    expect(section.candidates[0]?.image).toEqual({
      owner: SOURCE.owner,
      read: 'items.image',
      params: { name: 'a', workspaceId: 'w1' },
      revision: 'r1',
    });
  });
  it('归属一律按被调来源标注，答复里自称的归属不认；缺名称或标识的整条丢；同标识只留第一条', () => {
    const section = mentionSectionOf(
      {
        items: [
          { id: 'x', label: '甲', owner: '@fixture/other', source: 'forged', detail: '说明' },
          { id: 'x', label: '甲二' },
          { id: 'y' },
          { label: '无标识' },
          {
            id: 'z',
            label: '丙',
            avatar: { id: 'pkg', path: 'a.png' },
            seed: 's',
            product: 'agent-b',
          },
        ],
      },
      SOURCE,
    );

    expect(section).toEqual({
      owner: '@fixture/a',
      source: 'people',
      title: '可点名的 Agent',
      hint: '可点名对象',
      candidates: [
        { owner: '@fixture/a', source: 'people', id: 'x', label: '甲', detail: '说明' },
        {
          owner: '@fixture/a',
          source: 'people',
          id: 'z',
          label: '丙',
          avatar: { id: 'pkg', path: 'a.png' },
          seed: 's',
          product: 'agent-b',
        },
      ],
    });
    expect(
      mentionSectionOf(
        { items: Array.from({ length: 9 }, (_, i) => ({ id: `i${String(i)}`, label: 'x' })) },
        SOURCE,
        3,
      ).candidates,
    ).toHaveLength(3);
  });

  it('按针过滤、空节不摆；提示取第一节有候选且声明了提示的来源', () => {
    const sections = [
      mentionSectionOf({ items: [{ id: 'a', label: '甲' }] }, { ...SOURCE, hint: undefined }),
      mentionSectionOf(
        { items: [{ id: 'b', label: '乙', detail: '评审' }] },
        { ...SOURCE, id: 'more' },
      ),
    ];

    expect(matchingMentions(sections, '评审').map((one) => one.source)).toEqual(['more']);
    expect(mentionHintOf(sections)).toBe('可点名对象');
    expect(mentionHintOf([])).toBeUndefined();
  });
});

describe('取用', () => {
  it('同一作用域连续刷新时只接受最后一次请求的答复', async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    const call = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const bridge = { call };
    const catalog = [row('@fixture/a', 'active')];
    const { result } = renderHook(() =>
      useMentionCandidates({ bridge, catalog, scope: { workspaceId: 'w' } }),
    );
    act(() => result.current.refresh());
    expect(resolvers).toHaveLength(2);
    await act(async () => {
      resolvers[1]?.({ items: [{ id: 'new', label: '新候选' }] });
    });
    await act(async () => {
      resolvers[0]?.({ items: [{ id: 'old', label: '旧候选' }] });
    });
    expect(result.current.sections[0]?.candidates.map((one) => one.id)).toEqual(['new']);
  });

  it('重新打开候选时先清除上一次名单，避免停用项仍可选', async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    const bridge = {
      call: vi.fn(
        () =>
          new Promise<unknown>((resolve) => {
            resolvers.push(resolve);
          }),
      ),
    };
    const catalog = [row('@fixture/a', 'active')];
    const { result } = renderHook(() =>
      useMentionCandidates({ bridge, catalog, scope: { workspaceId: 'w' } }),
    );
    await act(async () => {
      resolvers[0]?.({ items: [{ id: 'old', label: '已停用' }] });
    });
    expect(result.current.sections[0]?.candidates[0]?.id).toBe('old');
    act(() => result.current.refresh());
    expect(result.current.sections).toEqual([]);
  });

  it('斜杠来源与 @ 来源分流，且停用来源不会出现', async () => {
    const slash = {
      id: 'guides',
      title: '指引',
      list: 'guides.list',
      trigger: 'slash' as const,
      mentionKind: 'guide',
    };
    const call = vi.fn(async () => ({ items: [{ id: 'research', label: '研究' }] }));
    const bridge = { call };
    const catalog = [row('@fixture/a', 'active', [slash]), row('@fixture/b', 'disabled', [slash])];
    const { result } = renderHook(() =>
      useMentionCandidates({
        bridge,
        catalog,
        scope: { workspaceId: 'w' },
      }),
    );
    await waitFor(() =>
      expect(result.current.slashSections?.[0]?.candidates[0]?.id).toBe('research'),
    );
    expect(result.current.sections).toEqual([]);
    expect(result.current.slashSections).toHaveLength(1);
  });
  it('显式带 owner 与作用域调用；作用域在答复回来前变了，那一份答复丢弃', async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    const call = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const bridge = { call };
    const catalog = [row('@fixture/a', 'active')];
    const { result, rerender } = renderHook(
      (props: { sessionId: string }) =>
        useMentionCandidates({
          bridge,
          catalog,
          scope: {
            workspaceId: 'w',
            sessionId: props.sessionId,
            summon: { provider: '@fixture/a', id: 'g' },
          },
        }),
      { initialProps: { sessionId: 's1' } },
    );

    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: '@fixture/a',
      method: 'people.list',
      params: {
        workspaceId: 'w',
        sessionId: 's1',
        limit: 50,
        summon: { provider: '@fixture/a', id: 'g' },
      },
    });
    rerender({ sessionId: 's2' });
    await act(async () => {
      resolvers[0]?.({ items: [{ id: 'old', label: '上一条会话的' }] });
      await Promise.resolve();
    });
    expect(result.current.sections).toEqual([]);
    await act(async () => {
      resolvers[1]?.({ items: [{ id: 'new', label: '这一条会话的' }] });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.sections[0]?.candidates.map((one) => one.id)).toEqual(['new']);
    });
  });

  it('一份来源失败不连累别的', async () => {
    const call = vi.fn(async (_method: string, params?: Record<string, unknown>) => {
      if (params?.pluginId === '@fixture/a') {
        throw new Error('down');
      }
      return { items: [{ id: 'ok', label: '可用' }] };
    });
    const bridge = { call };
    const catalog = [row('@fixture/a', 'active'), row('@fixture/b', 'active')];
    const { result } = renderHook(() =>
      useMentionCandidates({
        bridge,
        catalog,
        scope: { workspaceId: 'w' },
      }),
    );

    await waitFor(() => {
      expect(result.current.sections.map((one) => one.owner)).toEqual(['@fixture/b']);
    });
  });
});
