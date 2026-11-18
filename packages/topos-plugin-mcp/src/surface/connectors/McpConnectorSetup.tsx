import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, QRCode, Steps, Grid } from 'antd';
import { Button } from '@topos/ui/controls.js';
import type {
  McpPort,
  McpConnectorSetupState,
  McpConnectorDefinition,
} from '@/surface/model/index.js';
import styles from './mcp-connector-setup.module.css';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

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
  const [cancelling, setCancelling] = useState(false);
  const [pollError, setPollError] = useState('');
  const starting = useRef(false);
  const closing = useRef(false);
  const showPreparing = useWaitIndicator(busy && state === undefined, undefined, 0);
  const id = useRef<string | undefined>(undefined);
  const live = useRef(true);
  const currentPort = useRef(port);
  currentPort.current = port;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (id.current && !closing.current) {
        void currentPort.current
          .cancelConnector?.(definition.id, id.current)
          .catch(() => undefined);
      }
    };
  }, [definition.id]);
  const start = useCallback(async () => {
    if (starting.current || closing.current) {
      return;
    }
    starting.current = true;
    setBusy(true);
    setError('');
    setPollError('');
    try {
      const next = await port.connectConnector?.(definition.id);
      if (!next) {
        throw new Error('当前版本不支持此连接器，请更新应用。');
      }
      if (!live.current || closing.current) {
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
      starting.current = false;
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
        if (!stopped && !closing.current && next && next.id === stateId) {
          setState(next);
          setPollError('');
        }
      } catch {
        if (!stopped) {
          setPollError('暂时无法获取连接进度，将自动重试。');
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
    if (closing.current) {
      return;
    }
    closing.current = true;
    setCancelling(true);
    const attempt = id.current;
    try {
      if (attempt !== undefined) {
        await port.cancelConnector?.(definition.id, attempt);
        const latest = await port.connectorStatus?.(definition.id);
        id.current = undefined;
        if (latest?.id === attempt && latest.phase === 'ready') {
          onConnected();
          return;
        }
      }
      onClose();
    } catch {
      closing.current = false;
      setCancelling(false);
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
        ready && !cancelling ? (
          <Button type="primary" onClick={onConnected}>
            完成
          </Button>
        ) : (
          <WaitButton waiting={cancelling} onClick={() => void close()}>
            取消连接
          </WaitButton>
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
        {pollError && <Alert type="warning" showIcon title={pollError} />}
        {showPreparing && busy ? <p role="status">正在准备连接…</p> : null}
        {(!state && !busy) || failed ? (
          <p>
            <WaitButton
              type="primary"
              waiting={busy}
              disabled={cancelling}
              onClick={() => void start()}
            >
              {failed ? '重新连接' : '开始连接'}
            </WaitButton>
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
            <div className={styles.phase} role="status">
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
                    if (port.openExternal === undefined) {
                      return;
                    }
                    event.preventDefault();
                    setError('');
                    void port.openExternal(state.url as string).catch(() => {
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
