import type { PreferenceService } from '@/features/preferences/model/preferences-service.js';
import { useEffect, useRef, useState } from 'react';

import type {
  AppearanceSnapshot,
  PreferenceAction,
} from '@/features/preferences/model/preferences-state.js';

/**
 * 「和上次推的一样」的判据。**`pushAppearance` 往盘上写的每一格都得在这里**：少一格，
 * 只改那一格时键不变、推送被当成重复跳过——屏幕上立刻生效，盘上一个字都没记，重启就
 * 回去了（等宽字体、代码字号、动效、字体平滑四格从前就是这样丢的）。皮肤只取 id：
 * 用户皮肤带着整张图的 data URL，拼进键里就是每次比较都搬几 MB。
 *
 * **构图与叠加那几格是 id 之外唯一要另拼的一段。** 它们改在**同一套皮肤上**——用户在
 * 「外观 → 壁纸叠加」里拖一下滑块，id 一个字都不变，只取 id 的键因此不变，那次改动
 * 被当成重复跳过。这不是假设，是先写用例红过的那三条（`use-appearance-sync.test.tsx`
 * 的「只改壁纸叠加也要记到盘上」）。
 *
 * **只拼这一张表，不拼整份皮肤**：皮肤上其余每一格改动都必然伴随换 id 或换主题，
 * 而这张表是唯一一处「同一个 id、内容变了」的地方；整份 `JSON.stringify` 会把那几 MB
 * 的 data URL 搬进每一次渲染的比较里，而 agent 跑起来时 App 每收一帧就重渲染一次。
 */
function snapshotKey(state: AppearanceSnapshot): string {
  return [
    state.scheme,
    state.font,
    state.typeSize,
    state.skin.id,
    JSON.stringify(state.skin.heroComposition ?? null),
    state.monoFont,
    state.codeSize,
    state.motion,
    state.fontSmoothing,
    state.petVisible,
    state.selectedPetId,
    state.petScale,
  ].join('\0');
}

export function useAppearanceSync(
  service: PreferenceService | undefined,
  state: AppearanceSnapshot,
  dispatch: (action: PreferenceAction) => void,
  onError?: (error: unknown) => void,
): boolean {
  const hydrated = useRef(false);
  const listed = useRef<readonly string[]>([]);
  const skipEcho = useRef(false);
  const lastPushed = useRef<string | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const [authorityReady, setAuthorityReady] = useState(false);
  /*
   * **灌回那条 effect 不许把 `onError` 写进依赖表。**
   *
   * 它一进依赖表，调用方给一个行内箭头（`test/appearance-push-failure.test.tsx`
   * 就是这么给的，而那是完全合法的用法）就等于每次渲染都换一个身份 → effect 重跑
   * → `setReady` → 再渲染，React 直接报 “Maximum update depth exceeded”。
   * 灌回是**按 service 触发一次**的动作，与"谁来收错"无关，所以走 ref 取最新的那一个。
   */
  const errorSink = useRef(onError);
  errorSink.current = onError;
  useEffect(() => {
    if (service === undefined) {
      return undefined;
    }
    // 必须同步清掉：同一轮 effect 里紧跟着的写入若还看见 true，会把缺省皮肤写回盘。
    hydrated.current = false;
    skipEcho.current = false;
    lastPushed.current = undefined;
    listed.current = [];
    setReady(false);
    setAuthorityReady(false);
    let cancelled = false;
    void service
      .pullAppearance(dispatch)
      .then((pulled) => {
        if (!cancelled) {
          listed.current = pulled.listed;
          setAuthorityReady(true);
        }
      })
      /*
       * **灌回失败也要有出口。** 这里此前只有 `.then().finally()`：`desktop.settings`
       * 或 `desktop.skin.list` 抛出去时，那次拒绝无人接手（Node 22 的默认反应是把
       * 进程带走），而界面上一个字都没有。`finally` 那一段照旧跑——`ready` 仍然要
       * 置上，否则宿主刚重启的那一刻界面会卡在"还没灌回"的状态里，连本地改动都推不出去。
       */
      .catch((error: unknown) => {
        if (!cancelled) {
          errorSink.current?.(error);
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
  }, [service, dispatch]);
  /*
   * **宿主推过来的外观变更**：模型调了 `theme_apply`、用户点了头，盘上已经改完了。
   *
   * 不接这一条的后果不是报错，是"模型说换好了、屏幕纹丝不动，重启才看得见"——
   * 而那正是"把定制能力开给模型"这件事的验收标准。
   *
   * 接完要**压住回声**：宿主刚写完盘，原样再推一遍是白跑一趟，而且带着几 MB 的
   * 壁纸。`listed` 一并更新，否则那条补写分支会把刚采纳的皮肤再存一次。
   */
  useEffect(() => {
    if (service === undefined) {
      return undefined;
    }
    return service.subscribe((envelope) => {
      if (envelope.type !== 'desktop') {
        return;
      }
      void service
        .adoptAppearance(dispatch)
        .then((adopted) => {
          listed.current = adopted.listed;
          skipEcho.current = true;
        })
        .catch((error: unknown) => {
          onError?.(error);
        });
    });
  }, [service, dispatch, onError]);
  useEffect(() => {
    if (service === undefined || !hydrated.current || !ready) {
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
     * 补写那条路是**重连**：新 service 会重新灌回，皮肤不在清单里就立刻 save
     * （见 `test/appearance-push-failure.test.tsx` 第二条）。
     */
    void service.pushAppearance(state).catch((error: unknown) => {
      onError?.(error);
    });
  }, [service, ready, state, onError]);
  return authorityReady;
}
