import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, QRCode, Spin, Steps, Grid } from 'antd';
import type {
  McpPort,
  McpConnectorSetupState,
  McpConnectorDefinition,
} from '@/features/mcp/model/index.js';
import { desktopOpenerOf, OPEN_EXTERNAL_COMMAND } from '@/platform/desktop/open-link.js';
import styles from './mcp-connector-setup.module.css';
import { AppModal } from '@/shared/ui/AppOverlay.js';

export function McpConnectorSetup({
  port,
  definition,
  onClose,
  onConnected,
}: {
  port: McpPort;
  definition: McpConnectorDefinition;
  onClose: () => void;
  onConnected: () => void;
}) {
  const screens = Grid.useBreakpoint();
  const steps =
    definition.setup.kind === 'flow' && Array.isArray(definition.setup.steps)
      ? definition.setup.steps
      : [];
  const [state, setState] = useState<McpConnectorSetupState>();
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
        void currentPort.current
          .cancelConnector?.(definition.id, id.current)
          .catch(() => undefined);
      }
    };
  }, [definition.id]);
  const start = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const next = await port.connectConnector?.(definition.id);
      if (!next) {
        throw new Error('当前版本不支持此连接器，请更新应用。');
      }
      if (!live.current) {
        await port.cancelConnector?.(definition.id, next.id);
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
  }, [port, definition.id]);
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
        const next = await port.connectorStatus?.(definition.id);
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
  }, [port, definition.id, stateId, phase]);
  const close = async () => {
    try {
      if (id.current) {
        await port.cancelConnector?.(definition.id, id.current);
        const latest = await port.connectorStatus?.(definition.id);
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
      title={`连接${definition.name}`}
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
      <div className={styles.flow}>
        <p className={styles.introduction}>{definition.setup.introduction}</p>
        <Steps
          orientation={screens.sm ? 'horizontal' : 'vertical'}
          size="small"
          current={
            ready
              ? steps.length
              : Math.max(
                  0,
                  steps.findIndex((step) => step.id === state?.phase),
                )
          }
          items={steps.map((step) => ({ title: step.title }))}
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
            title={`${definition.name}连接成功`}
            description={`${state.account ?? '当前账号'}已连接，可在任务中使用。`}
          />
        )}
        {state && !ready && !failed && (
          <>
            <div className={styles.phase}>
              <Spin size="small" />{' '}
              <span>{steps.find((step) => step.id === state.phase)?.message}</span>
            </div>
            {state.url && (
              <div className={styles.authorization}>
                {steps.find((step) => step.id === state.phase)?.qr && (
                  <QRCode
                    type="svg"
                    value={state.url}
                    bgColor="#ffffff"
                    color="#000000"
                    size={180}
                  />
                )}
                <Button
                  type="primary"
                  href={state.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.openLink ?? ''}
                  onClick={(event) => {
                    const invoke = desktopOpenerOf(window);
                    if (invoke === undefined) {
                      return;
                    }
                    event.preventDefault();
                    setError('');
                    void invoke(OPEN_EXTERNAL_COMMAND, { url: state.url }).catch(() => {
                      if (live.current) {
                        setError('无法打开授权页面，请检查系统默认浏览器后重试。');
                      }
                    });
                  }}
                >
                  {steps.find((step) => step.id === state.phase)?.actionLabel ?? '打开授权页面'}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </AppModal>
  );
}
