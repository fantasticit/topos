/**
 * 输入框扩展那几块共用的取数（design §23.15 v2 修订·偏差 2）：平台只回这一句交给不交给本插件、
 * 以及**本插件自己**的那位收件人；附注只写得了本插件那一份。
 */
import { useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

export interface ComposerDraft {
  readonly addressed: boolean;
  readonly recipient: { readonly id: string; readonly label: string } | null;
  /** 输入框此刻有没有可打开的模型菜单（旧宿主不回这一格即当没有）。 */
  readonly modelMenu: boolean;
}

const NOBODY: ComposerDraft = { addressed: false, recipient: null, modelMenu: false };
/** 输入框里换收件人是用户手上的动作，这一档足够跟手，又不至于每帧问一次。 */
const DRAFT_INTERVAL_MS = 250;

export function draftOf(value: unknown): ComposerDraft {
  const row = value as { addressed?: unknown; recipient?: unknown; modelMenu?: unknown } | null;
  const recipient = row?.recipient as { id?: unknown; label?: unknown } | null | undefined;
  return {
    addressed: row?.addressed === true,
    modelMenu: row?.modelMenu === true,
    recipient:
      typeof recipient?.id === 'string' && typeof recipient.label === 'string'
        ? { id: recipient.id, label: recipient.label }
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

/** 把执行目录写成本插件的提交附注：空串即沿用当前工作区目录，不写。 */
export function annotateProject(client: Pick<PluginSurfaceClient, 'call'>, project: string): void {
  const value = project.trim() === '' ? null : { project };
  void client.call('composer.annotate', { value }).catch(() => undefined);
}
