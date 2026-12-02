/**
 * 输入框扩展那几块共用的取数（design §23.15 v2 修订·偏差 2）：平台只回这一句交给不交给本插件、
 * 此刻有没有可打开的模型菜单，以及选中的是不是**本插件自己**的引擎行。
 */
import { useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

export interface ComposerDraft {
  readonly addressed: boolean;
  /** 输入框此刻有没有可打开的模型菜单（旧宿主不回这一格即当没有）。 */
  readonly modelMenu: boolean;
  /** 选中的本插件引擎行（模型优先持有的会话里即绑定的那一行）；不是本插件的即 `null`。 */
  readonly engine: { readonly engineId: string; readonly ref: string } | null;
}

const NOBODY: ComposerDraft = { addressed: false, modelMenu: false, engine: null };
/** 输入框里换模型是用户手上的动作，这一档足够跟手，又不至于每帧问一次。 */
const DRAFT_INTERVAL_MS = 250;

export function draftOf(value: unknown): ComposerDraft {
  const row = value as { addressed?: unknown; modelMenu?: unknown; engine?: unknown } | null;
  const engine = row?.engine as { engineId?: unknown; ref?: unknown } | null | undefined;
  return {
    addressed: row?.addressed === true,
    modelMenu: row?.modelMenu === true,
    engine:
      typeof engine?.engineId === 'string' && typeof engine.ref === 'string'
        ? { engineId: engine.engineId, ref: engine.ref }
        : null,
  };
}

export function useComposerDraft(client: Pick<PluginSurfaceClient, 'call'>): ComposerDraft {
  const [draft, setDraft] = useState<ComposerDraft>(NOBODY);
  useEffect(() => {
    let live = true;
    const read = () => {
      void client
        .call('composer.draft')
        .then((value) => {
          const next = draftOf(value);
          if (live) {
            setDraft((previous) =>
              JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
            );
          }
        })
        .catch(() => undefined);
    };
    read();
    const timer = window.setInterval(read, DRAFT_INTERVAL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [client]);
  return draft;
}

/** 请平台暂停 / 恢复发送（草稿保留）；旧宿主不认这一项即当没说。 */
export function holdSend(client: Pick<PluginSurfaceClient, 'call'>, held: boolean): void {
  void client.call('composer.holdSend', { held }).catch(() => undefined);
}
