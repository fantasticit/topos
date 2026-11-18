import { useEffect, useRef, useState } from 'react';
import { Alert, Space, Typography } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { AppModal, confirmOverlay } from '@topos/ui/shared/ui/AppOverlay.js';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import type { HostBridge } from '@topos/ui/rpc.js';
import type { CalendarSyncStatus } from '../../sync-types.js';

type SyncAction = 'connect' | 'now' | 'disconnect';

function Connection({ bridge }: { bridge: HostBridge }) {
  const [status, setStatus] = useState<CalendarSyncStatus>();
  const [pending, setPending] = useState<SyncAction>();
  const actionRunning = useRef(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const showProgress = useWaitIndicator(
    pending !== undefined || status?.busy === true,
    undefined,
    0,
  );
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      if (actionRunning.current) {
        timer = setTimeout(() => void load(), 5000);
        return;
      }
      const request = generation.current;
      try {
        const result = await bridge.call('calendar.sync.status', { provider: 'outlook' });
        if (active && request === generation.current) {
          setStatus(result as CalendarSyncStatus);
          setError('');
        }
      } catch {
        if (active && request === generation.current) {
          setError('无法读取同步状态，请关闭后重试。');
        }
      }
      if (active) {
        timer = setTimeout(() => void load(), 5000);
      }
    };
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [bridge]);
  const action = async (method: SyncAction) => {
    if (actionRunning.current) {
      return;
    }
    actionRunning.current = true;
    generation.current++;
    setPending(method);
    setError('');
    try {
      const result = await bridge.call(`calendar.sync.${method}`, { provider: 'outlook' });
      setStatus(result as CalendarSyncStatus);
    } catch {
      try {
        const result = (await bridge.call('calendar.sync.status', {
          provider: 'outlook',
        })) as CalendarSyncStatus;
        setStatus(result);
        setError(result.error || '操作未完成，请检查经典版 Outlook 后重试。');
      } catch {
        setError('无法读取同步状态，请关闭后重试。');
      }
    } finally {
      generation.current++;
      actionRunning.current = false;
      setPending(undefined);
    }
  };
  const disabled = pending !== undefined || status === undefined || status.busy;
  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary">
        读取本机 Windows 经典版 Outlook 的默认日历。请先在 Outlook
        中配置账号并确认日历可以打开。新版 Outlook 不支持此连接方式。
      </Typography.Paragraph>
      <Typography.Paragraph type="secondary">
        同步过去 90 天至未来 365 天的日程。应用运行时每 5 分钟更新，仅从 Outlook 读取。
      </Typography.Paragraph>
      {error || status?.error ? (
        <Alert type="error" showIcon title={error || status?.error} />
      ) : null}
      {showProgress && (pending !== undefined || status?.busy) ? (
        <Typography.Text role="status">
          {pending === 'disconnect' ? '正在断开 Outlook 连接…' : '正在同步 Outlook 日程…'}
        </Typography.Text>
      ) : null}
      {status?.connected ? (
        <>
          <Typography.Text>
            已连接 ·{' '}
            {status.lastSync
              ? `上次同步：${new Date(status.lastSync).toLocaleString('zh-CN')}`
              : '等待首次同步'}
          </Typography.Text>
          <Space wrap>
            <Button type="primary" disabled={disabled} onClick={() => void action('now')}>
              立即同步
            </Button>
            <Button
              disabled={pending !== undefined}
              onClick={() =>
                confirmOverlay({
                  title: '断开 Outlook 连接',
                  content: '停止自动同步，已导入会议和提醒会保留。',
                  okText: '断开连接',
                  onOk: () => action('disconnect'),
                })
              }
            >
              断开连接
            </Button>
          </Space>
        </>
      ) : (
        <>
          <Button type="primary" disabled={disabled} onClick={() => void action('connect')}>
            连接并同步
          </Button>
          <Typography.Text type="secondary">
            首次连接可能启动 Outlook；若出现访问提示，请在 Outlook 中处理。
          </Typography.Text>
        </>
      )}
    </Space>
  );
}
export function CalendarSync({ bridge, onClose }: { bridge: HostBridge; onClose: () => void }) {
  return (
    <AppModal
      open
      title="经典版 Outlook 日历同步"
      width={600}
      footer={null}
      onCancel={onClose}
      mask={{ closable: false }}
    >
      <Connection bridge={bridge} />
    </AppModal>
  );
}
