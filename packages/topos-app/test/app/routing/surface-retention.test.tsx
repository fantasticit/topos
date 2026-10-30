import { act, cleanup, render, renderHook } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  SurfaceRetentionProvider,
  useRetainedSurfaceCounts,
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
  function Session(props: {
    readonly execution: 'embedded' | 'isolated';
    readonly close: () => void;
  }) {
    const registry = useSurfaceRetentionRegistry();
    useEffect(() => registry?.register(props), [registry, props]);
    return null;
  }
  function Counts(props: { readonly onCounts: (value: unknown) => void }) {
    props.onCounts(useRetainedSurfaceCounts());
    return null;
  }

  it('按隔离与嵌入分开计数；窗口关闭时吊销全部会话', () => {
    const closes = [vi.fn(), vi.fn(), vi.fn()];
    let counts: unknown;
    const wrap = (children: ReactNode) => (
      <SurfaceRetentionProvider>
        {children}
        <Counts onCounts={(value) => (counts = value)} />
      </SurfaceRetentionProvider>
    );
    render(
      wrap(
        <>
          <Session execution="isolated" close={closes[0]!} />
          <Session execution="embedded" close={closes[1]!} />
          <Session execution="embedded" close={closes[2]!} />
        </>,
      ),
    );
    expect(counts).toEqual({ isolated: 1, embedded: 2 });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(closes.every((close) => close.mock.calls.length === 1)).toBe(true);
  });
});
