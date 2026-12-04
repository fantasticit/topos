/**
 * 接管卡（本 change 初稿 v1 的 S4）：工具请用户本人在浏览器里完成一步时，平台把这张卡画在
 * 输入区的作答位置。自上而下：标题、固定说明、网站、模型给出的原因、三个按钮。
 *
 * - 「已完成，继续」作答 `done`；「取消」与 Esc 作答 `cancel`。同一张卡只作答一次，作答本身
 *   失败（连接断开等）才放开再答。作答之后平台收卡，这里不画已答状态。
 * - 「打开浏览器」只调带到前台的 control，不作答、卡留着。在途时按钮标为忙，不重复发起；
 *   答不成时按钮恢复可再点，**不出提示**：已批文字里没有这一句（`design.md` §13.9）。
 * - 卡出现时焦点在主按钮，Tab 依次经过三个按钮。
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import {
  HANDOFF_CANCEL,
  HANDOFF_DONE,
  HANDOFF_INSTRUCTION,
  HANDOFF_SITE_LABEL,
  HANDOFF_TITLE,
} from '../../copy.js';
import {
  HANDOFF_CANCEL_CHOICE,
  HANDOFF_DONE_CHOICE,
  HANDOFF_REVEAL,
  type HandoffPayload,
} from '../../handoff-methods.js';
import { OPEN_BROWSER } from '../browser-status.js';

type HandoffClient = Pick<PluginSurfaceClient, 'call' | 'callControl'>;

/** 作答：同一张卡只发一次；发送失败时放开，让用户可以再答。 */
function useAnswer(client: HandoffClient) {
  const answered = useRef(false);
  return (choiceId: string, value: string) => {
    if (answered.current) {
      return;
    }
    answered.current = true;
    client
      .call('input-request.answer', { action: { kind: 'choice', choiceId, value } })
      .catch(() => {
        answered.current = false;
      });
  };
}

/** 「打开浏览器」：只答成与不成，两种都不改卡；在途时不重复发起。 */
function useReveal(client: HandoffClient, payload: HandoffPayload) {
  const inFlight = useRef(false);
  const [revealing, setRevealing] = useState(false);
  const reveal = () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setRevealing(true);
    client
      .callControl(HANDOFF_REVEAL, { sessionId: payload.sessionId, tabId: payload.tabId })
      .catch(() => undefined)
      .finally(() => {
        inFlight.current = false;
        setRevealing(false);
      });
  };
  return { revealing, reveal };
}

export function HandoffCard(props: {
  readonly client: HandoffClient;
  readonly payload: HandoffPayload;
}) {
  const { client, payload } = props;
  const titleId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const answer = useAnswer(client);
  const { revealing, reveal } = useReveal(client, payload);
  // Esc 的监听只挂一次，经这个引用拿到最新的作答函数。
  const cancel = useRef<() => void>(() => undefined);
  cancel.current = () => answer(HANDOFF_CANCEL_CHOICE, HANDOFF_CANCEL);

  useEffect(() => {
    primary.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      cancel.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <section className="ba-handoff" aria-labelledby={titleId} data-handoff-card>
      <h2 id={titleId} className="ba-handoff-title">
        {HANDOFF_TITLE}
      </h2>
      <p className="ba-handoff-line">{HANDOFF_INSTRUCTION}</p>
      <p className="ba-handoff-line" data-handoff-site>
        {HANDOFF_SITE_LABEL}
        <span className="ba-handoff-site">{payload.site}</span>
      </p>
      <blockquote className="ba-handoff-reason" data-handoff-reason>
        {payload.reason}
      </blockquote>
      <div className="ba-handoff-actions">
        <Button
          ref={primary}
          type="primary"
          htmlType="button"
          data-handoff-done
          onClick={() => answer(HANDOFF_DONE_CHOICE, HANDOFF_DONE)}
        >
          {HANDOFF_DONE}
        </Button>
        <Button
          htmlType="button"
          data-handoff-reveal
          aria-busy={revealing}
          aria-disabled={revealing}
          onClick={reveal}
        >
          {OPEN_BROWSER}
        </Button>
        <Button htmlType="button" data-handoff-cancel onClick={() => cancel.current()}>
          {HANDOFF_CANCEL}
        </Button>
      </div>
    </section>
  );
}
