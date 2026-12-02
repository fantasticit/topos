import { useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import {
  mountOwner,
  useOperation,
  useResource,
  type Scope,
  type PluginSurfaceClient,
} from './surface-basis.js';
import { TerminalScreen, type TerminalDescriptor } from './terminal-screen.js';
import styles from './terminal.module.css';
const labels: Record<string, string> = {
  starting: '启动中',
  running: '运行中',
  exited: '已退出',
  failed: '失败',
  interrupted: '已中断',
};
async function authorizeTerminal(client: PluginSurfaceClient): Promise<boolean> {
  const preferences = (await client.callControl('terminal.preferences.read')) as {
    document: { value: { shellId: string } } | null;
    shells: { id: string; command: string }[];
  };
  const shell =
    preferences.shells.find((one) => one.id === preferences.document?.value.shellId) ??
    preferences.shells[0];
  if (!shell) {
    throw new Error('尚未发现可用命令解释器，请在开发偏好中检查配置。');
  }
  const result = (await client.call('process-grants.authorize', {
    requests: [
      { requestId: 'interactive', executableId: `shell-${shell.id}`, command: shell.command },
    ],
  })) as { authorized?: boolean };
  return result.authorized === true;
}
function Workspace({ client, workspaceId, sessionId }: Scope) {
  const list = useResource(
    async () =>
      ((await client.callControl('terminal.list')) as TerminalDescriptor[]).filter(
        (one) => one.workspaceId === workspaceId && one.sessionId === sessionId,
      ),
    [client, workspaceId, sessionId],
  );
  const [terminals, setTerminals] = useState<TerminalDescriptor[]>([]);
  const [selectedId, select] = useState<string>();
  const [denied, setDenied] = useState(false);
  const operation = useOperation();
  const request = useRef(crypto.randomUUID());
  useEffect(() => {
    if (list.value) {
      setTerminals(list.value);
      select(list.value[0]?.id);
    }
    if (!list.loading) {
      void client.report({ active: !list.error }).catch(() => undefined);
    }
  }, [client, list.value, list.loading, list.error]);
  const selected = terminals.find((one) => one.id === selectedId);
  const update = (value: TerminalDescriptor) =>
    setTerminals((old) => old.map((one) => (one.id === value.id ? value : one)));
  const fail = (terminal: TerminalDescriptor, reason: string) =>
    update({ ...terminal, state: 'failed', failureReason: reason });
  const open = async () => {
    setDenied(false);
    if (!(await authorizeTerminal(client))) {
      setDenied(true);
      return;
    }
    const value = (await client.callControl('terminal.open', {
      workspaceId,
      sessionId,
      requestId: request.current,
      columns: 80,
      rows: 24,
    })) as TerminalDescriptor;
    request.current = crypto.randomUUID();
    setTerminals((old) =>
      old.some((one) => one.id === value.id)
        ? old.map((one) => (one.id === value.id ? value : one))
        : [...old, value],
    );
    select(value.id);
  };
  const close = async (terminal: TerminalDescriptor) => {
    await client.callControl('terminal.close', {
      workspaceId,
      sessionId,
      id: terminal.id,
      generation: terminal.generation,
    });
    setTerminals((old) => old.filter((one) => one.id !== terminal.id));
    if (selectedId === terminal.id) {
      select(terminals.find((one) => one.id !== terminal.id)?.id);
    }
  };
  const rawError = list.error || operation.error;
  const error = rawError.includes('grant-missing-or-revoked')
    ? '命令执行授权已失效，请重新授权后重试。'
    : rawError;
  const stopped = selected && !['running', 'starting'].includes(selected.state);
  const overlay = denied || error || list.loading || !selected || stopped;
  let reason =
    selected?.failureReason ??
    `终端${labels[selected?.state ?? ''] ?? '状态不可用'}，可新建终端继续。`;
  let action = '新建终端';
  if (!selected) {
    reason = '新建终端后，可在当前任务的工作区执行命令。';
  }
  if (stopped || error) {
    action = '重试';
  }
  if (denied || selected?.failureKind === 'authorization') {
    action = '重新授权';
  }
  if (list.loading) {
    reason = '正在读取终端…';
  }
  if (denied) {
    reason = '未授予命令执行权限，请重新授权以启动终端。';
  }
  if (error) {
    reason = error;
  }
  return (
    <div className={styles.workspace}>
      <header className={styles.toolbar}>
        <div className={styles.tabs} role="tablist" aria-label="终端">
          {terminals.map((terminal, index) => (
            <div className={styles.tabItem} key={terminal.id}>
              <button
                type="button"
                role="tab"
                id={`tab-${terminal.id}`}
                aria-controls={`panel-${terminal.id}`}
                aria-selected={terminal.id === selectedId}
                tabIndex={terminal.id === selectedId ? 0 : -1}
                onKeyDown={(event) => {
                  const movements: Record<string, number> = {
                    ArrowRight: 1,
                    ArrowLeft: -1,
                    Home: -index,
                    End: terminals.length - 1 - index,
                  };
                  const movement = movements[event.key];
                  if (movement === undefined) {
                    return;
                  }
                  event.preventDefault();
                  const next = (index + movement + terminals.length) % terminals.length;
                  select(terminals[next]!.id);
                  const tabs = event.currentTarget
                    .closest('[role="tablist"]')
                    ?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
                  tabs?.[next]?.focus();
                }}
                onClick={() => {
                  setDenied(false);
                  select(terminal.id);
                }}
              >
                <span
                  className={styles.statusMark}
                  data-state={terminal.state}
                  aria-hidden="true"
                />
                终端 {index + 1} · {labels[terminal.state] ?? '状态不可用'}
              </button>
              <button
                type="button"
                className={styles.icon}
                aria-label={`关闭终端 ${index + 1}`}
                disabled={operation.pending}
                onClick={() => void operation.run(() => close(terminal))}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m4 4 8 8M12 4l-8 8" />
                </svg>
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className={styles.icon}
          aria-label="新建终端"
          title="新建终端"
          disabled={operation.pending || list.loading}
          onClick={() => void operation.run(open)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>
      </header>
      <div className={styles.body}>
        {terminals.map((terminal) => (
          <div
            key={terminal.id}
            role="tabpanel"
            id={`panel-${terminal.id}`}
            aria-labelledby={`tab-${terminal.id}`}
            hidden={terminal.id !== selectedId}
            className={styles.panel}
          >
            <TerminalScreen
              terminal={terminal}
              client={client}
              active={terminal.id === selectedId && !overlay}
              update={update}
              fail={(reason) => fail(terminal, reason)}
            />
          </div>
        ))}
        {overlay ? (
          <div className={styles.state} role={error || stopped ? 'alert' : 'status'}>
            <p>{reason}</p>
            {!list.loading ? (
              <Button
                disabled={operation.pending}
                onClick={() => void operation.run(list.error ? async () => list.reload() : open)}
              >
                {action}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
export function TerminalPane(scope: Scope) {
  return <Workspace key={`${scope.workspaceId}:${scope.sessionId}`} {...scope} />;
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('terminal-workspace', TerminalPane, element, client, true, true);
