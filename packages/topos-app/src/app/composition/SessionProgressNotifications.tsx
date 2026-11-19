import { Alert, Popconfirm, Space } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { useEffect, useRef, useState } from 'react';
import { appNotification } from '@/shared/ui/app-statics.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { WAIT_FEEDBACK_DELAY_MS } from '@topos/ui/shared/ui/use-wait-indicator.js';

const ACTIVE = new Set<UiSession['phase']>(['queued', 'running', 'needs-input']);
const PHASE: Record<UiSession['phase'], string> = {
  queued: '等待执行',
  running: '正在执行',
  'needs-input': '等待您的确认',
  idle: '本轮任务已结束',
  error: '任务执行失败',
};

function titleOf(session: UiSession): string {
  if (session.runOutcome === 'stopped') {
    return '任务已停止';
  }
  return PHASE[session.runOutcome === 'failed' ? 'error' : session.phase];
}

export function SessionProgressNotifications(props: {
  readonly sessions: readonly UiSession[];
  readonly visibleSession: string | null;
  readonly onOpen: (session: UiSession) => void;
  readonly onStop?: ((sessionId: string) => Promise<void>) | undefined;
}) {
  const previousVisible = useRef(props.visibleSession);
  const latest = useRef(props);
  latest.current = props;
  const cards = useRef(new Map<string, { title: string; canStop: boolean }>());
  const ignored = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const api = appNotification();
    const close = (id: string) => {
      cards.current.delete(id);
      api.destroy(`session-progress:${id}`);
    };
    const show = (session: UiSession) => {
      const id = session.sessionId;
      const canStop = ACTIVE.has(session.phase) && latest.current.onStop !== undefined;
      cards.current.set(id, { title: titleOf(session), canStop });
      api.open({
        key: `session-progress:${id}`,
        title: titleOf(session),
        description:
          mentionPlainText(session.title ?? session.preview ?? '') || '打开会话查看进展。',
        placement: 'topRight',
        style: { marginTop: 'var(--shell-titlebar-height, 54px)' },
        duration: 0,
        role: 'status',
        onClose: () => {
          if (cards.current.delete(id)) {
            ignored.current.add(id);
          }
        },
        actions: (
          <SessionNotificationActions
            onOpen={() => {
              close(id);
              latest.current.onOpen(session);
            }}
            onStop={
              canStop
                ? (id) => {
                    const stop = latest.current.onStop;
                    return stop === undefined
                      ? Promise.reject(new Error('后台服务尚未连接。'))
                      : stop(id);
                  }
                : undefined
            }
            sessionId={id}
          />
        ),
      });
    };
    const visible = latest.current.visibleSession;
    const departed = previousVisible.current;
    previousVisible.current = visible;
    const sessions = new Map(
      latest.current.sessions.map((session) => [session.sessionId, session]),
    );
    for (const id of cards.current.keys()) {
      if (!sessions.has(id) || id === visible) {
        close(id);
      }
    }
    for (const [id, timer] of timers.current) {
      const session = sessions.get(id);
      if (!session || !ACTIVE.has(session.phase) || id === visible) {
        clearTimeout(timer);
        timers.current.delete(id);
        if (session && id !== visible && !ACTIVE.has(session.phase)) {
          show(session);
        }
      }
    }
    for (const id of ignored.current) {
      if (!sessions.has(id)) {
        ignored.current.delete(id);
      }
    }
    for (const session of sessions.values()) {
      const id = session.sessionId;
      const active = ACTIVE.has(session.phase);
      if (!active) {
        ignored.current.delete(id);
      }
      const card = cards.current.get(id);
      if (card !== undefined) {
        if (
          card.title !== titleOf(session) ||
          card.canStop !== (active && props.onStop !== undefined)
        ) {
          show(session);
        }
        continue;
      }
      if (
        active &&
        id === departed &&
        id !== visible &&
        !ignored.current.has(id) &&
        !timers.current.has(id)
      ) {
        const timer = setTimeout(() => {
          timers.current.delete(id);
          const current = latest.current.sessions.find((one) => one.sessionId === id);
          if (
            current !== undefined &&
            ACTIVE.has(current.phase) &&
            latest.current.visibleSession !== id
          ) {
            show(current);
          }
        }, WAIT_FEEDBACK_DELAY_MS);
        timers.current.set(id, timer);
      }
    }
  }, [props.sessions, props.visibleSession, props.onStop]);
  useEffect(() => {
    const shown = cards.current;
    const scheduled = timers.current;
    return () => {
      for (const id of shown.keys()) {
        appNotification().destroy(`session-progress:${id}`);
      }
      shown.clear();
      for (const timer of scheduled.values()) {
        clearTimeout(timer);
      }
      scheduled.clear();
    };
  }, []);
  return null;
}

function SessionNotificationActions(props: {
  readonly sessionId: string;
  readonly onStop: ((id: string) => Promise<void>) | undefined;
  readonly onOpen: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const stop = props.onStop;
  const interrupt = async () => {
    if (stop === undefined) {
      return;
    }
    setPending(true);
    setFailed(false);
    try {
      await stop(props.sessionId);
    } catch {
      setPending(false);
      setFailed(true);
    }
  };
  return (
    <>
      {failed ? <Alert type="error" showIcon title="未能停止任务，请重试。" /> : null}
      <Space wrap>
        {stop === undefined ? null : (
          <Popconfirm
            title="停止任务并撤下排队的指令？"
            okText="停止任务"
            cancelText="继续执行"
            disabled={pending}
            onConfirm={() => void interrupt()}
          >
            <Button size="small" aria-busy={pending} aria-disabled={pending}>
              {pending ? '正在停止' : '停止任务'}
            </Button>
          </Popconfirm>
        )}
        <Button size="small" onClick={props.onOpen}>
          查看会话
        </Button>
      </Space>
    </>
  );
}
