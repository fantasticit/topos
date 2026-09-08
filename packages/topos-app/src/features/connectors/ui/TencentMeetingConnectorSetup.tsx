import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Spin, Steps } from 'antd';
import type { McpPort, TencentMeetingSetupState } from '@/features/mcp/model/index.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';

const PHASES = {
  installing: 0,
  authorizing: 1,
  checking: 2,
  ready: 3,
  failed: 0,
  cancelled: 0,
};
export function TencentMeetingConnectorSetup({
  port,
  onClose,
  onConnected,
}: {
  port: McpPort;
  onClose: () => void;
  onConnected: () => void;
}) {
  const [state, setState] = useState<TencentMeetingSetupState>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useRef<string | undefined>(undefined);
  const live = useRef(true);
  const currentPort = useRef(port);
  currentPort.current = port;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (id.current) {
        void currentPort.current.cancelTencentMeeting?.(id.current).catch(() => undefined);
      }
    };
  }, []);
  const start = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const next = await port.connectTencentMeeting?.();
      if (!next) {
        throw new Error('当前版本不支持腾讯会议连接，请更新应用。');
      }
      if (!live.current) {
        await port.cancelTencentMeeting?.(next.id);
        return;
      }
      id.current = next.id;
      setState(next);
    } catch (cause) {
      if (live.current) {
        setError(cause instanceof Error ? cause.message : '连接失败，请重试。');
      }
    } finally {
      if (live.current) {
        setBusy(false);
      }
    }
  }, [port]);
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void start();
    }
  }, [start]);
  const stateId = state?.id;
  const phase = state?.phase;
  useEffect(() => {
    if (!phase || ['ready', 'failed', 'cancelled'].includes(phase)) {
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await port.tencentMeetingStatus?.();
        if (!stopped && next && next.id === stateId) {
          setState(next);
        }
      } catch {
        if (!stopped) {
          setError('暂时无法获取连接进度，请检查网络或取消后重试。');
        }
      }
      if (!stopped) {
        timer = setTimeout(() => void poll(), 1000);
      }
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [port, stateId, phase]);
  const close = async () => {
    try {
      if (id.current) {
        await port.cancelTencentMeeting?.(id.current);
        const latest = await port.tencentMeetingStatus?.();
        if (latest?.id === id.current && latest.phase === 'ready') {
          onConnected();
          return;
        }
      }
      onClose();
    } catch {
      setError('暂时无法关闭连接流程，请检查后台服务后重试。');
    }
  };
  const failed = state?.phase === 'failed' || state?.phase === 'cancelled';
  const ready = state?.phase === 'ready';
  return (
    <AppModal
      open
      centered
      title="连接腾讯会议"
      footer={
        ready ? (
          <Button type="primary" onClick={onConnected}>
            完成
          </Button>
        ) : (
          <Button onClick={() => void close()}>取消连接</Button>
        )
      }
      onCancel={() => void close()}
      width={640}
    >
      <p>授权后，可在不同任务中使用腾讯会议的会议与受邀成员管理能力。</p>
      <Steps
        size="small"
        current={state ? PHASES[state.phase] : 0}
        items={[{ title: '安装组件' }, { title: '账号授权' }, { title: '检测连接' }]}
      />
      {(error || state?.error) && <Alert type="error" showIcon title={error || state?.error} />}
      {!state || failed ? (
        <p>
          <Button type="primary" loading={busy} onClick={() => void start()}>
            {failed ? '重新连接' : '开始连接'}
          </Button>
        </p>
      ) : null}
      {ready && (
        <Alert
          type="success"
          showIcon
          title="腾讯会议连接成功"
          description={`${state.account ?? '当前账号'}已连接，可在任务中使用。`}
        />
      )}
      {state && !ready && !failed && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBlock: 16 }}>
            <Spin size="small" /> {PHASE_MESSAGES[state.phase]}
          </div>
          {state.url && (
            <div style={{ display: 'grid', justifyItems: 'center', gap: 16, padding: 16 }}>
              <Button type="primary" href={state.url} target="_blank" rel="noopener noreferrer">
                打开腾讯会议授权页面
              </Button>
            </div>
          )}
        </>
      )}
    </AppModal>
  );
}

const PHASE_MESSAGES: Record<TencentMeetingSetupState['phase'], string> = {
  installing: '首次使用需要准备连接器组件，正在校验并安装…',
  authorizing: '请打开腾讯会议官方页面，确认账号与授权范围。',
  checking: '正在验证账号并检查可用能力…',
  ready: '',
  failed: '',
  cancelled: '',
};
