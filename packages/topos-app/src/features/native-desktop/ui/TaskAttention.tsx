import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { useEffect, useRef, useState } from 'react';
import { Button, Space } from 'antd';
import type { NativeCall } from '../model/native-port.js';
import styles from './native-desktop.module.css';

interface Ticket {
  requestRevision: string;
  actionable: boolean;
  detail: string | null;
  actions: string[];
}
export function TaskAttention(props: {
  call: NativeCall;
  workspaceId: string;
  sessionId: string;
  revision: number;
  onOpen: () => void;
}) {
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const scope = `${props.workspaceId}\0${props.sessionId}\0${props.revision}`;
  const current = useRef(scope);
  const { call, workspaceId, sessionId, revision } = props;
  current.current = scope;
  useEffect(() => {
    const epoch = ++generation.current;
    let active = true;
    setTickets(null);
    setError('');
    void call('desktop.attention.read', { workspaceId, sessionId })
      .then((value) => {
        if (active && generation.current === epoch) {
          setTickets(value as Ticket[]);
        }
      })
      .catch(() => {
        if (active && generation.current === epoch) {
          setError('请求暂不可读取，请返回任务处理。');
        }
      });
    return () => {
      active = false;
    };
  }, [call, workspaceId, sessionId, revision]);
  const answer = async (decision: 'allowed-once' | 'rejected') => {
    const ticket = tickets?.length === 1 ? tickets[0] : undefined;
    if (busy || !ticket?.actionable || !ticket.actions.includes(decision)) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = (await props.call('desktop.attention.answer', {
        requestRevision: ticket.requestRevision,
        decision,
      })) as { accepted: boolean };
      if (current.current !== scope) {
        return;
      }
      setTickets([]);
      if (!result.accepted) {
        setError('请求已变化，请返回任务重新确认。');
      }
    } catch {
      if (current.current === scope) {
        setTickets([]);
        setError('请求已过期或连接中断，请返回任务处理。');
      }
    } finally {
      setBusy(false);
    }
  };
  const ticket = tickets?.length === 1 ? tickets[0] : undefined;
  return (
    <div className={styles.attention}>
      {tickets === null && !error ? <p role="status">正在读取确认事项…</p> : null}
      {ticket?.actionable && ticket.detail ? (
        <>
          <p>单次只读操作</p>
          <pre className={styles.detail}>{ticket.detail}</pre>
          <Space>
            <Button disabled={busy} onClick={() => void answer('rejected')}>
              拒绝
            </Button>
            <Button disabled={busy} onClick={() => void answer('allowed-once')}>
              允许一次
            </Button>
          </Space>
        </>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      <BackButton size="small" onClick={props.onOpen}>
        返回任务处理
      </BackButton>
    </div>
  );
}
