import { describeTaskFailure } from '../../model/task-error.js';
import { t } from '@/shared/i18n/locale.js';
import { Button, Popover, Space } from 'antd';
import { Sparkles as Sparkle } from '@topos/ui/icons.js';
import { useEffect, useRef, useState } from 'react';
import type { ComposerInputTicket } from '@topos/plugin-contract';
import { useComposerAddress } from '../composer/composer-address.js';
import { useTaskRequest } from './task-session-context.js';
import styles from './task-management.module.css';
export function TaskRecommendation() {
  const { session, call, active } = useTaskRequest();
  const address = useComposerAddress();
  const [suggestion, setSuggestion] = useState<{ text: string; ticket: ComposerInputTicket }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inflight = useRef<string | undefined>(undefined);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
      if (inflight.current) {
        void call('auxiliary.cancel', { requestId: inflight.current }).catch(() => undefined);
      }
    },
    [call, session?.ref.sessionId, session?.phase],
  );
  const generate = async () => {
    const ticket = address.input?.captureInput();
    if (!ticket || !session) {
      setError('输入区尚未就绪，请重新打开当前任务后重试。');
      return;
    }
    const id = crypto.randomUUID();
    inflight.current = id;
    const at = ++generation.current;
    setBusy(true);
    setError('');
    setSuggestion(undefined);
    try {
      const result = (await call('auxiliary.generate', {
        ...session.ref,
        purpose: 'prompt-recommendation',
        requestId: id,
      })) as { status: string; result?: string };
      if (!active() || generation.current !== at) {
        return;
      }
      const current = address.input?.captureInput();
      if (
        !current ||
        current.draftId !== ticket.draftId ||
        current.revision !== ticket.revision ||
        current.from !== ticket.from ||
        current.to !== ticket.to
      ) {
        setError('草稿已变化，本次建议已丢弃。');
        return;
      }
      if (result.status !== 'completed' || !result.result) {
        setError('建议未能完成，不会自动重发。请核对辅助模型配置。');
        return;
      }
      setSuggestion({ text: result.result, ticket: current });
    } catch (cause) {
      if (active() && generation.current === at) {
        setError(
          await describeTaskFailure(call, cause, t('本次操作未完成，请保留当前输入后重试。')),
        );
      }
    } finally {
      if (active() && generation.current === at) {
        setBusy(false);
        inflight.current = undefined;
      }
    }
  };
  return (
    <Popover
      trigger="click"
      title={t('下一步建议')}
      content={
        <div className={styles.stack} style={{ maxWidth: 320 }}>
          <p className={styles.notice}>使用已配置的辅助模型；只填入草稿，不自动发送。</p>
          {error ? <p role="alert">{error}</p> : null}
          {suggestion ? <p>{suggestion.text}</p> : null}
          <Space>
            <Button loading={busy} onClick={() => void generate()}>
              生成建议
            </Button>
            {busy ? (
              <Button
                onClick={() => {
                  generation.current++;
                  setBusy(false);
                  if (inflight.current) {
                    void call('auxiliary.cancel', { requestId: inflight.current }).catch(
                      () => undefined,
                    );
                  }
                }}
              >
                取消
              </Button>
            ) : null}
            {suggestion ? (
              <Button
                type="primary"
                onClick={() => {
                  if (address.input?.applyInput(suggestion.ticket, suggestion.text)) {
                    setSuggestion(undefined);
                  } else {
                    setSuggestion(undefined);
                    setError('草稿已变化，请重新生成建议。');
                  }
                }}
              >
                填入草稿
              </Button>
            ) : null}
          </Space>
        </div>
      }
    >
      <Button size="small" type="text" icon={<Sparkle />}>
        下一步建议
      </Button>
    </Popover>
  );
}
