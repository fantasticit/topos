/**
 * 把「这一句交给谁」按一块输入框扩展所属插件绑好（design §23.15 v2 修订·偏差 2）：它只读得到交给
 * 自己的那一份、只写得了自己的附注、只替自己请求暂停发送。界面自报的任何归属都不认——插件身份
 * 取自目录里的这块界面。
 */
import { useEffect, useMemo, useRef } from 'react';

import type { SurfaceComposerPort } from '@/app/routing/plugin-surface-hosting.js';
import {
  addonVisible,
  draftAnswerOf,
  useComposerAddress,
  useComposerToolbar,
} from '@/features/conversation/index.js';
import type { ComposerInputTicket } from '@topos/plugin-contract';

export function useComposerPort(pluginId: string, allowReplacement = false): SurfaceComposerPort {
  const address = useComposerAddress();
  const { presentInput, ownsInput } = useComposerToolbar();
  const latest = useRef(address);
  latest.current = address;
  // 这一块扩展自己的暂停请求凭据：同一插件的几块各算各的，卸下时只撤自己那一份。
  const token = useMemo(() => ({ pluginId }), [pluginId]);
  useEffect(() => () => latest.current.holdSend?.(token, pluginId, false), [token, pluginId]);
  useEffect(
    () => () => {
      presentInput(token, false);
    },
    [presentInput, token, address],
  );
  return useMemo(() => {
    let issued: ComposerInputTicket | null = null;
    let target: typeof latest.current.input;
    const consume = (ticket: ComposerInputTicket) => {
      if (
        issued === null ||
        target !== latest.current.input ||
        !Object.keys(issued).every(
          (key) =>
            issued![key as keyof ComposerInputTicket] === ticket[key as keyof ComposerInputTicket],
        )
      ) {
        return undefined;
      }
      issued = null;
      return target;
    };
    return {
      captureInput: () => {
        target = latest.current.input;
        issued = target?.captureInput() ?? null;
        return issued;
      },
      applyInput: (ticket, text) => consume(ticket)?.applyInput(ticket, text) ?? false,
      submitInput: (ticket, text) =>
        consume(ticket)?.submitInput?.(ticket, text) ?? { applied: false, accepted: false },
      ownsInput: () => ownsInput(token),
      presentInput: (active) => allowReplacement && presentInput(token, active),
      draft: () => draftAnswerOf(latest.current, pluginId),
      annotate: (value) => latest.current.annotate(pluginId, value),
      openModelMenu: () => latest.current.openModelMenu?.() ?? false,
      holdSend: (held) => {
        const hold = latest.current.holdSend;
        hold?.(token, pluginId, held);
        return hold !== undefined;
      },
    };
  }, [pluginId, token, presentInput, ownsInput, allowReplacement]);
}

/** 这一块此刻该不该画：`addressed` 的只在这一句交给它所属插件时出现。 */
export function useAddonVisible(surface: {
  readonly pluginId: string;
  readonly composerVisibility?: string | undefined;
}): boolean {
  return addonVisible(surface, useComposerAddress());
}
