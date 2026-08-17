import { useEffect, useRef, useState } from 'react';

import { pullAppearance, pushAppearance, type AppearanceSnapshot } from './appearance-sync.js';
import type { AppAction } from './app-state.js';
import type { HostBridge } from './host-bridge.js';

function snapshotKey(state: AppearanceSnapshot): string {
  return `${state.scheme}\0${state.font}\0${state.typeSize}\0${state.skin.id}`;
}

export function useAppearanceSync(
  bridge: HostBridge | undefined,
  state: AppearanceSnapshot,
  dispatch: (action: AppAction) => void,
  onError?: (error: unknown) => void,
): void {
  const hydrated = useRef(false);
  const listed = useRef<readonly string[]>([]);
  const skipEcho = useRef(false);
  const lastPushed = useRef<string | undefined>(undefined);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (bridge === undefined) {
      return undefined;
    }
    // 必须同步清掉：同一轮 effect 里紧跟着的写入若还看见 true，会把缺省皮肤写回盘。
    hydrated.current = false;
    skipEcho.current = false;
    lastPushed.current = undefined;
    listed.current = [];
    setReady(false);
    let cancelled = false;
    void pullAppearance(bridge, dispatch)
      .then((pulled) => {
        if (!cancelled) {
          listed.current = pulled.listed;
        }
      })
      .finally(() => {
        if (cancelled) {
          return;
        }
        skipEcho.current = true;
        hydrated.current = true;
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, dispatch]);
  useEffect(() => {
    if (bridge === undefined || !hydrated.current || !ready) {
      return;
    }
    const key = snapshotKey(state);
    if (skipEcho.current) {
      skipEcho.current = false;
      lastPushed.current = key;
      // 灌回失败会落成原生：这时写回去会把盘上记住的 skinId 盖掉。
      // 灌回成功或用户皮肤本来就在清单里：盘上已有，不必再写。
      // 灌回期间用户刚传了一张新图：id 不在清单里，必须立刻 save。
      if (state.skin.origin !== 'user' || listed.current.includes(state.skin.id)) {
        return;
      }
    } else if (lastPushed.current === key) {
      return;
    }
    lastPushed.current = key;
    /*
     * **失败要报出去**，但 `lastPushed` 不撤。
     *
     * 报：不报就是"传完图立刻生效、刷新全没了"，三处无声（实测原话）。
     * 不撤：`state` 每次渲染都是新对象，而 agent 跑起来时 App 每收一帧就重渲染一次。
     * 一撤，宿主下线期间就变成每帧一次失败请求加一条提示——洪水。
     * 补写那条路是**重连**：新 bridge 会重新灌回，皮肤不在清单里就立刻 save
     * （见 `test/appearance-push-failure.test.tsx` 第二条）。
     */
    void pushAppearance(bridge, state).catch((error: unknown) => {
      onError?.(error);
    });
  }, [bridge, ready, state, onError]);
}
