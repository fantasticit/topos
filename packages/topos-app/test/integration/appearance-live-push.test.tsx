import { createPreferenceService } from '@/features/preferences/data/preferences-service.js';
import { useMemo } from 'react';
/**
 * **模型改完外观，界面当场变**——不许要求重启。
 *
 * 宿主那一侧的工具落完盘会广播一条 `desktop` 信封（`ToposHost.emitDesktop`）。
 * 这一份钉的是客户端收到它之后真的去重读了，而且**压过了本地那份用户皮肤**。
 *
 * 最后半句是重点：灌回那条路刻意有一道守卫——`state.skin.origin === 'user'` 时
 * 不许被盘上的值盖掉（防的是"刚传完图、灌回把它冲掉"）。而宿主推过来的这一条
 * 恰恰是**权威的**：改动就是从盘上发起的。分不清这两者的话，症状是"模型说换好了、
 * 屏幕纹丝不动"——而这正是本轮要挡住的那个验收缺口。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { useEffect, useReducer, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { appearanceSnapshotOf } from '@/app/composition/use-workspace-appearance.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { useAppearanceSync } from '@/features/preferences/application/use-appearance-sync.js';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { createAppearanceFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
});

const OCEAN = {
  schemaVersion: 1,
  id: 'ocean-night',
  name: '深海',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
};

const SAND = {
  ...OCEAN,
  id: 'sand-day',
  name: '沙丘',
  appearance: 'light',
  colors: { accent: '#B4622A', secondary: '#8A7B62', surface: '#FAF4E8', text: '#2C2418' },
};

/** 一台盘上有两套主题的机器；`current` 决定这一刻生效的是哪一套。 */
function themedHost(current: {
  skinId?: string;
  scheme?: string;
}): ReturnType<typeof createAppearanceFakeHost> {
  const host = createAppearanceFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    host.calls.push(params === undefined ? { method } : { method, params });
    if (method === 'desktop.settings') {
      return { appearance: { ...current } };
    }
    if (method === 'desktop.skin.list') {
      return [OCEAN, SAND];
    }
    if (method === 'desktop.remember-appearance' || method === 'desktop.skin.save') {
      return {};
    }
    return original(method, params);
  };
  return host;
}

function Harness({ host }: { host: HostBridge }) {
  const [bridge, setBridge] = useState<HostBridge | undefined>();
  const [state, dispatch] = useReducer(reduceApp, initialState());
  useAppearanceSync(
    useMemo(() => createPreferenceService(bridge), [bridge]),
    appearanceSnapshotOf(state),
    dispatch,
  );
  useEffect(() => {
    setBridge(host);
  }, [host]);
  return <span data-skin={state.skin.id} data-scheme={state.scheme} />;
}

function shown(attribute: string): string | null | undefined {
  return document.querySelector(`[data-skin]`)?.getAttribute(attribute);
}

/*
 * 外观快照走 `appearanceSnapshotOf`，**不在用例里手抄一份字段清单**：手抄的那一份
 * 每加一格外观就要跟着改一次，而漏改不会红在"少记了一格"上，只会红在类型上——
 * 换句话说它守不住自己想守的东西。用与生产同一个函数，用例才真的在问"推上去的是
 * 界面此刻的外观"。
 */
describe('宿主推来的外观变更', () => {
  it('模型换了主题之后，界面当场跟着换——哪怕此刻用着的是一套用户皮肤', async () => {
    const current: { skinId?: string; scheme?: string } = { skinId: OCEAN.id, scheme: 'dark' };
    const host = themedHost(current);

    render(<Harness host={host} />);
    await waitFor(() => {
      expect(shown('data-skin')).toBe(OCEAN.id);
    });

    // 模型在别处改了盘上的配置，然后宿主广播一声。
    current.skinId = SAND.id;
    current.scheme = 'light';
    host.emit({ type: 'desktop', change: 'appearance' });

    await waitFor(() => {
      expect(shown('data-skin')).toBe(SAND.id);
    });
  });

  it('只切明暗也当场生效：不点名主题时皮肤留着，明暗跟着走', async () => {
    const current: { skinId?: string; scheme?: string } = { skinId: OCEAN.id, scheme: 'dark' };
    const host = themedHost(current);

    render(<Harness host={host} />);
    await waitFor(() => {
      expect(shown('data-scheme')).toBe('dark');
    });

    current.scheme = 'light';
    host.emit({ type: 'desktop', change: 'appearance' });

    await waitFor(() => {
      expect(shown('data-scheme')).toBe('light');
    });
    expect(shown('data-skin')).toBe(OCEAN.id);
  });

  /**
   * **别的信封不许触发重读。** 一条帧一条状态就去拉一遍外观（还带着几 MB 的壁纸），
   * agent 跑起来时每秒几十次——那不是性能问题，是把主题面板拖成一路重绘。
   */
  it('会话状态帧不会招来一次外观重读', async () => {
    const host = themedHost({ skinId: OCEAN.id, scheme: 'dark' });

    render(<Harness host={host} />);
    await waitFor(() => {
      expect(shown('data-skin')).toBe(OCEAN.id);
    });
    const before = host.calls.filter((entry) => entry.method === 'desktop.settings').length;

    host.emit({ type: 'status', sessionId: 's1', phase: 'running' });

    await waitFor(() => {
      expect(shown('data-skin')).toBe(OCEAN.id);
    });
    expect(host.calls.filter((entry) => entry.method === 'desktop.settings').length).toBe(before);
  });
});

/**
 * 这一条钉的是**信封过得了那条线**。
 *
 * 上面几条是直接往订阅者手里塞信封，绕过了解码：真实路径上它先要过
 * `parseClientEnvelope`，而那个函数认不出来的一律**丢掉**（那条纪律本身是对的，
 * 一次协议增补不该让整页白屏）。少了这一条，宿主发得再勤界面也收不到，
 * 而全链路一个错都不报。
 *
 * 写在这里而不是 `live-state.test.ts`：那份文件另有人在改，这一条与本轮的
 * 三条用例同生共死，放一起更容易看出它守的是什么。
 */
describe('desktop 信封的解码', () => {
  it('宿主发来的外观变更认得出来', () => {
    expect(parseClientEnvelope({ type: 'desktop', change: 'appearance' })).toEqual({
      type: 'desktop',
      change: 'appearance',
    });
  });

  it('说不出改了什么的那种一律丢掉——凭它去拉一遍配置是在猜', () => {
    expect(parseClientEnvelope({ type: 'desktop' })).toBeUndefined();
    expect(parseClientEnvelope({ type: 'desktop', change: 'whatever' })).toBeUndefined();
  });
});
