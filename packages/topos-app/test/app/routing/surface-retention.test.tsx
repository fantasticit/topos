import { act, cleanup, render, renderHook } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  SurfaceContextsProvider,
  SurfaceRetentionProvider,
  type SurfaceContexts,
  useRetainedSurfaces,
  useSurfaceRetentionRegistry,
  type RetentionCandidate,
} from '@/app/routing/surface-retention.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type Props = {
  readonly active: string | undefined;
  readonly candidates: readonly RetentionCandidate<string>[];
  readonly available?: ReadonlySet<string>;
};

function candidate(identity: string, context = 'w1'): RetentionCandidate<string> {
  return { key: `${identity}@${context}`, identity, value: `${identity} in ${context}` };
}

function retained(initialProps: Props) {
  return renderHook(
    (props: Props) => useRetainedSurfaces(props.active, props.candidates, props.available),
    { initialProps },
  );
}

describe('统一保留层', () => {
  it('只保留访问过的条目；身份不再可用（停用、撤下、摘要变化）立即释放', () => {
    const list = [candidate('a'), candidate('b'), candidate('c')];
    const view = retained({ active: 'a@w1', candidates: list });
    expect(view.result.current.map((entry) => entry.key)).toEqual(['a@w1']);
    view.rerender({ active: 'b@w1', candidates: list });
    expect(view.result.current.map((entry) => [entry.key, entry.visible])).toEqual([
      ['a@w1', false],
      ['b@w1', true],
    ]);
    view.rerender({ active: 'b@w1', candidates: [candidate('b'), candidate('c')] });
    expect(view.result.current.map((entry) => entry.key)).toEqual(['b@w1']);
  });

  it('不按数量淘汰：访问过的条目全部保留', () => {
    const list = Array.from({ length: 12 }, (_, index) => candidate(`s${String(index)}`));
    const view = retained({ active: list[0]?.key, candidates: list });
    for (const entry of list) {
      view.rerender({ active: entry.key, candidates: list });
    }
    expect(view.result.current).toHaveLength(12);
  });

  it('不按时间淘汰：隐藏任意时长后仍在', () => {
    vi.useFakeTimers();
    const list = [candidate('a'), candidate('b')];
    const view = retained({ active: 'a@w1', candidates: list });
    view.rerender({ active: 'b@w1', candidates: list });
    act(() => vi.advanceTimersByTime(24 * 60 * 60 * 1_000));
    view.rerender({ active: 'b@w1', candidates: list });
    expect(view.result.current.map((entry) => entry.key)).toEqual(['a@w1', 'b@w1']);
  });

  it('上下文变化不作废旧条目：旧条目沿用它最后的值隐藏着，切回直接命中', () => {
    const view = retained({ active: 'a@w1', candidates: [candidate('a', 'w1')] });
    view.rerender({ active: 'a@w2', candidates: [candidate('a', 'w2')] });
    expect(view.result.current.map((entry) => [entry.key, entry.value, entry.visible])).toEqual([
      ['a@w1', 'a in w1', false],
      ['a@w2', 'a in w2', true],
    ]);
    view.rerender({ active: 'a@w1', candidates: [candidate('a', 'w1')] });
    expect(view.result.current.map((entry) => [entry.key, entry.visible])).toEqual([
      ['a@w1', true],
      ['a@w2', false],
    ]);
  });
});

describe('保留登记', () => {
  function Session(props: { readonly close: () => void }) {
    const registry = useSurfaceRetentionRegistry();
    useEffect(() => registry?.register(props), [registry, props]);
    return null;
  }

  it('窗口关闭时吊销全部登记着的会话；已卸载的不再吊销', () => {
    const closes = [vi.fn(), vi.fn(), vi.fn()];
    const view = render(
      <SurfaceRetentionProvider>
        <Session close={closes[0]!} />
        <Session close={closes[1]!} />
        <Session close={closes[2]!} />
      </SurfaceRetentionProvider>,
    );
    view.rerender(
      <SurfaceRetentionProvider>
        <Session close={closes[0]!} />
        <Session close={closes[1]!} />
      </SurfaceRetentionProvider>,
    );
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(closes.map((close) => close.mock.calls.length)).toEqual([1, 1, 0]);
  });
});

describe('工作区或会话已不存在', () => {
  type ContextProps = Props & { readonly contexts: SurfaceContexts };
  const scoped = (identity: string, workspaceId: string, sessionId?: string) => ({
    key: JSON.stringify([identity, workspaceId, sessionId ?? null]),
    identity,
    value: identity,
    context: { workspaceId, ...(sessionId === undefined ? {} : { sessionId }) },
  });
  /** 存在性由上层提供方给出：每次 rerender 连同提供方一起换值。 */
  function retainedWith(initialProps: ContextProps) {
    const result: { current: readonly { key: string }[] } = { current: [] };
    function Probe(props: Props) {
      result.current = useRetainedSurfaces(props.active, props.candidates);
      return null;
    }
    const tree = (props: ContextProps) => (
      <SurfaceContextsProvider value={props.contexts}>
        <Probe active={props.active} candidates={props.candidates} />
      </SurfaceContextsProvider>
    );
    const view = render(tree(initialProps));
    return { result, rerender: (props: ContextProps) => view.rerender(tree(props)) };
  }
  const contextsOf = (
    workspaces: string[],
    sessions: string[] = [],
    listed: string[] = workspaces,
  ): SurfaceContexts => ({
    workspaces: new Set(workspaces),
    sessions: new Set(sessions),
    listedWorkspaces: new Set(listed),
  });

  it('所在工作区被删除：隐藏条目立即释放；此刻显示着的不受影响', () => {
    const a = scoped('page', 'w1');
    const b = scoped('page', 'w2');
    const view = retainedWith({
      active: a.key,
      candidates: [a],
      contexts: contextsOf(['w1', 'w2']),
    });
    view.rerender({ active: b.key, candidates: [b], contexts: contextsOf(['w1', 'w2']) });
    expect(view.result.current).toHaveLength(2);
    view.rerender({ active: b.key, candidates: [b], contexts: contextsOf(['w2']) });
    expect(view.result.current.map((entry) => entry.key)).toEqual([b.key]);
    view.rerender({ active: b.key, candidates: [b], contexts: contextsOf([]) });
    expect(view.result.current.map((entry) => entry.key)).toEqual([b.key]);
  });

  it('所属会话被删除（其工作区的会话清单已知且不含它）：隐藏条目立即释放', () => {
    const s1 = scoped('overlay', 'w1', 's1');
    const s2 = scoped('overlay', 'w1', 's2');
    const view = retainedWith({
      active: s1.key,
      candidates: [s1],
      contexts: contextsOf(['w1'], ['s1', 's2']),
    });
    view.rerender({ active: s2.key, candidates: [s2], contexts: contextsOf(['w1'], ['s1', 's2']) });
    expect(view.result.current).toHaveLength(2);
    view.rerender({ active: s2.key, candidates: [s2], contexts: contextsOf(['w1'], ['s2']) });
    expect(view.result.current.map((entry) => entry.key)).toEqual([s2.key]);
  });

  it('会话清单还不知道的工作区里的会话条目不释放（不把「没列出」当成「已删除」）', () => {
    const s1 = scoped('overlay', 'w1', 's1');
    const s2 = scoped('overlay', 'w2', 's2');
    const view = retainedWith({
      active: s1.key,
      candidates: [s1],
      contexts: contextsOf(['w1', 'w2'], ['s1'], ['w1']),
    });
    view.rerender({
      active: s2.key,
      candidates: [s2],
      contexts: contextsOf(['w1', 'w2'], ['s2'], ['w2']),
    });
    expect(view.result.current.map((entry) => entry.key)).toEqual([s1.key, s2.key]);
  });
});
