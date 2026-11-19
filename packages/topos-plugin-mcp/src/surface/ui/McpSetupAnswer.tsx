import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { Alert, Space } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { useEffect, useRef, useState } from 'react';
import type { InputRequest } from '@topos/core/protocol';
import { McpEditor, emptyMcpEditor, mcpEditorOf, type McpEditorState } from './McpEditor.js';
import { messageOf } from '../model/mcp-view-helpers.js';
import type { McpPort } from '../model/mcp-port.js';
import type { McpServerRow, McpServiceRequirement } from '../model/mcp-types.js';
import styles from './mcp-setup-answer.module.css';

export function McpSetupAnswer(props: {
  readonly request: InputRequest;
  readonly service: McpServiceRequirement;
  readonly port?: McpPort | undefined;
  readonly enable?: (() => Promise<void>) | undefined;
  readonly onChoice: (choiceId: 'ready' | 'skip') => void;
}) {
  const { port, enable } = props;
  const [server, setServer] = useState<McpServerRow>();
  const [editor, setEditor] = useState<McpEditorState>();
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error !== '') {
      errorRef.current?.focus();
    }
  }, [error]);
  const { service } = props;
  useEffect(() => {
    let current = true;
    if (port === undefined) {
      return;
    }
    setLoading(true);
    void port
      .load()
      .then((listing) => {
        if (current) {
          setServer(listing.servers.find((row) => row.id === service.serverId));
        }
      })
      .catch((cause: unknown) => {
        if (current) {
          setError(messageOf(cause));
        }
      })
      .finally(() => {
        if (current) {
          setLoading(false);
        }
      });
    return () => {
      current = false;
    };
  }, [port, service.serverId]);
  const attempt = async (action: () => Promise<void>) => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const activate = async () => {
    if (port === undefined) {
      return;
    }
    const result = await port.activate(service.serverId);
    const names = result.test.tools.map((tool) => tool.name);
    if (
      !result.test.ok ||
      !service.toolPatterns.every((pattern) =>
        names.some((name) =>
          pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern,
        ),
      )
    ) {
      throw new Error(
        '服务连接未通过，或未提供此任务需要的工具。请检查服务地址、凭据与工具清单后重试。',
      );
    }
    props.onChoice('ready');
  };
  const configure = () =>
    setEditor({
      ...(server === undefined ? emptyMcpEditor() : mcpEditorOf(server)),
      id: service.serverId,
      name: server?.name ?? service.name,
      idLocked: true,
    });
  return (
    <section className={styles.root} data-mcp-setup-answer>
      <div className={styles.body}>
        <h3>连接{service.name}</h3>
        <p>{editor === undefined ? props.request.prompt : '请填写服务提供方给出的连接信息。'}</p>
        {error === '' ? null : (
          <div ref={errorRef} tabIndex={-1} data-mcp-setup-error role="alert">
            <Alert type="error" showIcon title={error} />
          </div>
        )}
        {loading ? <WaitSkeleton label="正在读取服务配置" /> : null}
        {editor === undefined ? null : (
          <McpEditor
            state={editor}
            connectOnSave
            onClose={() => setEditor(undefined)}
            onSave={async (draft) => {
              await attempt(async () => {
                if (port === undefined) {
                  throw new Error('服务管理暂不可用，请重新连接宿主后重试。');
                }
                const listing = await port.upsert({ ...draft, id: service.serverId });
                const saved = listing.servers.find((row) => row.id === service.serverId);
                setServer(saved);
                if (saved !== undefined) {
                  setEditor({ ...mcpEditorOf(saved), idLocked: true });
                }
                await activate();
              });
            }}
          />
        )}
      </div>
      <Space wrap className={styles.actions ?? ''}>
        {port === undefined ? (
          <WaitButton
            disabled={enable === undefined}
            waiting={busy}
            onClick={() => {
              if (enable !== undefined) {
                void attempt(enable);
              }
            }}
          >
            启用 MCP 服务
          </WaitButton>
        ) : null}
        {port === undefined || editor !== undefined ? null : (
          <Button
            type="primary"
            disabled={loading || busy}
            data-mcp-setup-configure
            onClick={configure}
          >
            配置连接
          </Button>
        )}
        {port === undefined || server === undefined || editor !== undefined ? null : (
          <WaitButton waiting={busy} data-mcp-setup-connect onClick={() => void attempt(activate)}>
            连接并继续
          </WaitButton>
        )}
        <Button disabled={busy} data-mcp-setup-skip onClick={() => props.onChoice('skip')}>
          暂时跳过
        </Button>
      </Space>
    </section>
  );
}
