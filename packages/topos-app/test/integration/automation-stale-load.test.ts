import { createAutomationService } from '@topos/plugin-automation/surface/data/automation-service.js';
/**
 * **过期的那一轮取数不许写进状态。**
 *
 * `loadAutomation` 是 N+1 轮 RPC（一次 `automation.list`，每条任务再一次
 * `automation.runs`），因此它慢，且**两轮的回话顺序与发起顺序无关**。
 *
 * 真实的坏法：用户打开这一屏，第一轮还在路上；他在列表上把某条任务的开关拨了一下，
 * 写完之后这一屏重取——第二轮往往先回来，把新事实画上屏；随后第一轮那份**旧快照**
 * 落地，把它整个盖掉。**屏幕上那个开关弹回拨之前的位置并停在那儿，而盘上已经改了。**
 * 他会再拨一次，于是又写了一遍。没有任何一处会报错。
 *
 * 挡住它的是 effect 里那个 `let live = true` 与清理函数里的 `live = false`——**删掉之后
 * 全量用例全绿**，这一份补的就是那个空缺。
 *
 * 用例里一个固定墙钟 `sleep` 都没有：两轮各自的落地时机由用例**手里那两个 resolve**
 * 说了算，顺序是造出来的，不是等出来的。
 */
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

type LiveAction = { type: 'hydrate'; automation: AutomationSnapshot };
import { useAutomation } from '@topos/plugin-automation/surface/application/use-automation.js';
import type { AutomationSnapshot } from '@topos/plugin-automation/surface/model/automation-view.js';
import { emptyAutomation } from '@topos/plugin-automation/surface/model/automation-view.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const bridge = { call: async () => ({}) } as unknown as HostBridge;

/** 一份认得出来的快照：`error` 这一格就够当指纹，且它是真会上屏的那一格。 */
function snapshot(mark: string): AutomationSnapshot {
  return { ...emptyAutomation(), error: mark };
}

interface Staged {
  readonly seen: LiveAction[];
  readonly rounds: ((value: AutomationSnapshot) => void)[];
  readonly view: ReturnType<typeof renderHook<ReturnType<typeof useAutomation>, { route: string }>>;
}

/**
 * 把这个 hook 架起来，**每一轮取数都攥在用例手里**：第 N 轮什么时候落地、落地成什么，
 * 由 `rounds[N]` 说了算。
 */
function stage(initialRoute: 'automation' | 'transcript' = 'automation'): Staged {
  const seen: LiveAction[] = [];
  const rounds: ((value: AutomationSnapshot) => void)[] = [];
  const load = (): Promise<AutomationSnapshot> =>
    new Promise<AutomationSnapshot>((resolve) => {
      rounds.push(resolve);
    });
  const service = { ...createAutomationService(bridge)!, load };
  const view = renderHook(
    ({ route }: { route: string }) =>
      useAutomation(
        service,
        route === 'automation',
        emptyAutomation(),
        (snapshot) => seen.push({ type: 'hydrate', automation: snapshot }),
        // 能力块那张表与这一份用例无关：它问的是"过期的那一轮会不会写进状态"。
        [],
      ),
    { initialProps: { route: initialRoute as string } },
  );
  return { seen, rounds, view };
}

/** 落进状态的那几份快照的指纹，按落地先后。 */
function hydrated(actions: readonly LiveAction[]): readonly string[] {
  return actions.flatMap((one) =>
    one.type === 'hydrate' && one.automation !== undefined ? [one.automation.error] : [],
  );
}

/** 让某一轮落地，并把 React 的更新收进 `act`。 */
async function land(
  rounds: readonly ((value: AutomationSnapshot) => void)[],
  round: number,
  mark: string,
): Promise<void> {
  const resolve = rounds[round];
  if (resolve === undefined) {
    throw new Error(`第 ${round} 轮压根没发出去（一共只发了 ${rounds.length} 轮）。`);
  }
  await act(async () => {
    resolve(snapshot(mark));
  });
}

describe('这一屏的取数：晚回来的旧那一轮不许盖掉新的', () => {
  it('第二轮先回来、第一轮随后落地：屏幕上停在第二轮那一份', async () => {
    const { seen, rounds, view } = stage();

    // 用户在第一轮还没回来时拨了一下开关：这一屏重取，于是有了第二轮。
    await act(async () => {
      view.result.current.onRefresh?.();
    });
    expect(rounds).toHaveLength(2);

    await land(rounds, 1, '第二轮');
    await land(rounds, 0, '第一轮');

    expect(hydrated(seen)).toEqual(['第二轮']);
  });

  it('切走这一页之后那一轮才回来：一个字都不写进状态', async () => {
    const { seen, rounds, view } = stage();

    view.rerender({ route: 'transcript' });
    await land(rounds, 0, '切走之前发出去的那一轮');

    expect(hydrated(seen)).toEqual([]);
  });

  /**
   * **对照：没过期的那一轮照旧落地。** 没有这一条，把这一整条取数路径拆掉也能让上面
   * 两条全绿——而那是"这一屏永远空着"。
   */
  it('唯一那一轮回来时正常落地', async () => {
    const { seen, rounds } = stage();

    await land(rounds, 0, '唯一那一轮');

    expect(hydrated(seen)).toEqual(['唯一那一轮']);
  });
});
