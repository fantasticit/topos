import { Alert, Card } from 'antd';
import { Button } from '@topos/ui/controls.js';
import type { CalendarNotificationPort } from '../model/notifications.js';
import { calendarItems } from '../data/calendar-response.js';
import { useEffect, useRef, useState } from 'react';
import type { HostBridge } from '@topos/ui/rpc.js';
import type { CalendarItem } from '../model/calendar.js';
import styles from './calendar.module.css';
export function CalendarReminders({
  bridge,
  onOpen,
  notifications,
  onItems,
}: {
  bridge: HostBridge | undefined;
  onOpen: (item?: CalendarItem) => void;
  onItems?: (items: readonly CalendarItem[]) => void;
  notifications: CalendarNotificationPort;
}) {
  const [items, setItems] = useState<CalendarItem[]>([]);
  useEffect(() => {
    onItems?.(items);
  }, [items, onItems]);
  useEffect(
    () => () => {
      onItems?.([]);
    },
    [onItems],
  );
  const [error, setError] = useState('');
  const [dismissed, setDismissed] = useState(false);
  const known = useRef(new Set<string>());
  const [permissionMissing, setPermissionMissing] = useState(false);
  const [retry, setRetry] = useState(0);
  const sent = useRef(new Set<string>());
  useEffect(() => {
    if (bridge === undefined) {
      return;
    }
    let active = true;
    let timer: number | undefined;
    const check = async () => {
      try {
        const result = calendarItems(await bridge.call('calendar.reminders'));
        if (!active) {
          return;
        }
        const keys = new Set(result.map((one) => JSON.stringify([one.id, one.revision])));
        if ([...keys].some((key) => !known.current.has(key))) {
          setDismissed(false);
        }
        known.current = keys;
        setItems(result);
        setError('');
        let unavailable = false;
        for (const one of result) {
          const key = `${one.id}:${one.revision}`;
          if (!active || one.notifiedAt !== null) {
            continue;
          }
          const delivered =
            sent.current.has(key) ||
            (await notifications.deliver({
              title: '事项提醒',
              body: one.title,
            }));
          if (!active) {
            return;
          }
          if (delivered === true) {
            sent.current.add(key);
            await bridge.call('calendar.receipt', {
              id: one.id,
              remindAt: one.remindAt,
              revision: one.revision,
              kind: 'notified',
            });
          } else if (delivered === false) {
            unavailable = true;
          }
        }
        setPermissionMissing(unavailable);
      } catch {
        if (active) {
          setError('提醒暂不可用，请检查服务连接后重试。');
        }
      } finally {
        if (active) {
          timer = window.setTimeout(() => void check(), 15000);
        }
      }
    };
    void check();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [bridge, retry, notifications]);
  const acknowledge = async (one: CalendarItem) => {
    try {
      await bridge?.call('calendar.receipt', {
        id: one.id,
        remindAt: one.remindAt,
        revision: one.revision,
        kind: 'acknowledged',
      });
      setItems((current) => current.filter((item) => item.id !== one.id));
      setError('');
    } catch {
      setError('未能更新提醒状态，请重试。');
    }
  };
  if (dismissed || (items.length === 0 && !error)) {
    return null;
  }
  return (
    <section className={styles.reminders ?? ''} aria-label="事项提醒" aria-live="polite">
      <Card
        size="small"
        title={items.length === 0 ? '事项提醒' : `事项提醒 · ${items.length} 项待处理`}
        extra={
          <div className={styles.reminderActions ?? ''}>
            <Button type="text" size="small" onClick={() => onOpen(items[0])}>
              查看日历
            </Button>
            <Button type="text" size="small" onClick={() => setDismissed(true)}>
              关闭提醒
            </Button>
          </div>
        }
      >
        <div className={styles.reminderBody ?? ''}>
          {error ? (
            <Alert
              type="error"
              showIcon
              title={error}
              action={
                <Button size="small" onClick={() => setRetry((value) => value + 1)}>
                  重试
                </Button>
              }
            />
          ) : null}
          {items.map((one) => (
            <div className={styles.reminderRow ?? ''} key={one.id}>
              <div className={styles.reminderContent ?? ''}>
                <strong>{one.title}</strong>
                <p>
                  {one.dueAt === null
                    ? one.date
                    : `${new Date(one.dueAt).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 截止`}
                  {one.priority === 'high' ? ' · 高优先级' : ''}
                </p>
                <Button size="small" type="primary" onClick={() => onOpen(one)}>
                  查看事项
                </Button>
              </div>
              <Button size="small" type="text" onClick={() => void acknowledge(one)}>
                标记已读
              </Button>
            </div>
          ))}
          {permissionMissing ? (
            <Alert
              type="info"
              showIcon
              title="系统通知暂不可用，仍可在此查看提醒。"
              action={
                <Button
                  size="small"
                  onClick={() =>
                    void notifications
                      .requestPermission()
                      .then((permission) => {
                        setPermissionMissing(!permission);
                        setRetry((value) => value + 1);
                      })
                      .catch(() => setError('无法开启系统通知，请检查系统通知设置。'))
                  }
                >
                  设置通知
                </Button>
              }
            />
          ) : null}
        </div>
      </Card>
    </section>
  );
}
