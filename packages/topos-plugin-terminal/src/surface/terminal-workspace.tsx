import { useEffect, useRef, useState } from 'react';
import { Button, Input, InputNumber, Select } from 'antd';
import {
  mountOwner,
  useOperation,
  useResource,
  Feedback,
  type Scope,
  type PluginSurfaceClient,
} from './surface-basis.js';
import styles from './workbench.module.css';
interface Terminal {
  id: string;
  generation: string;
  workspaceId: string;
  sessionId: string;
  state: string;
  exitCode?: number | null;
  fallback?: boolean;
}
interface Output extends Terminal {
  chunks: { sequence: number; text: string }[];
  sequence: number;
  gap: boolean;
}
const labels: Record<string, string> = {
  starting: '启动中',
  running: '运行中',
  exited: '已退出',
  failed: '失败',
  interrupted: '已中断',
};
/** 文本终端消费真实 PTY 输出；不把控制序列当成产品文字或可执行 HTML。 */
export function terminalText(text: string) {
  const escape = String.fromCharCode(27);
  const bell = String.fromCharCode(7);
  return text
    .replace(new RegExp(`${escape}\\][^${bell}]*(?:${bell}|${escape}\\\\)`, 'gu'), '')
    .replace(new RegExp(`${escape}\\[[0-?]*[ -/]*[@-~]`, 'gu'), '')
    .replace(/[^\n]*\r(?!\n)/gu, '');
}
export function TerminalPane({ client, workspaceId, sessionId }: Scope) {
  const list = useResource(
    async () =>
      ((await client.callControl('terminal.list')) as Terminal[]).filter(
        (one) => one.workspaceId === workspaceId && one.sessionId === sessionId,
      ),
    [client, workspaceId, sessionId],
  );
  const [selected, setSelected] = useState<Terminal>();
  const [output, setOutput] = useState('');
  const [gap, setGap] = useState(false);
  const [input, setInput] = useState('');
  const [columns, setColumns] = useState(80);
  const [rows, setRows] = useState(24);
  const operation = useOperation();
  const request = useRef(crypto.randomUUID());
  const root = useRef<HTMLDivElement>(null);
  const sequence = useRef(0);
  const outputBuffer = useRef('');
  const readVersion = useRef(0);
  const params = { workspaceId, sessionId, id: selected?.id, generation: selected?.generation };
  const read = async () => {
    if (!selected) {
      return;
    }
    const version = readVersion.current;
    const result = (await client.callControl('terminal.read', {
      ...params,
      afterSequence: sequence.current,
    })) as Output;
    if (version !== readVersion.current) {
      return;
    }
    sequence.current = result.sequence;
    const combined = outputBuffer.current + result.chunks.map((one) => one.text).join('');
    if (combined.length > 262144) {
      setGap(true);
    }
    outputBuffer.current = combined.slice(-262144);
    setOutput(outputBuffer.current);
    setGap((old) => old || result.gap);
    setSelected((old) => (old ? { ...old, state: result.state } : old));
  };
  useEffect(() => {
    if (!selected) {
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        if (active && root.current?.getClientRects().length && !document.hidden) {
          await read();
        }
      } catch {
        if (active) {
          setGap(true);
        }
      }
      if (active) {
        timer = setTimeout(() => void poll(), 500);
      }
    };
    void poll();
    return () => {
      active = false;
      readVersion.current++;
      clearTimeout(timer);
    };
  }, [selected?.id, selected?.generation, client, workspaceId, sessionId]);
  const select = (terminal: Terminal) => {
    readVersion.current++;
    setSelected(terminal);
    sequence.current = 0;
    outputBuffer.current = '';
    setOutput('');
    setGap(false);
  };
  return (
    <div ref={root} className={styles.content}>
      <header className={styles.header}>
        <h2>终端</h2>
        <div className={styles.actions}>
          <Button
            disabled={operation.pending}
            onClick={() =>
              void operation.run(async () => {
                const result = (await client.callControl('terminal.open', {
                  workspaceId,
                  sessionId,
                  requestId: request.current,
                  columns,
                  rows,
                })) as Terminal;
                request.current = crypto.randomUUID();
                select(result);
                list.reload();
              })
            }
          >
            新建终端
          </Button>
          <Button
            disabled={!selected || operation.pending}
            onClick={() => void operation.run(read)}
          >
            刷新输出
          </Button>
        </div>
      </header>
      <Feedback error={list.error || operation.error} loading={list.loading} retry={list.reload} />
      {!list.loading && list.value?.length === 0 && !selected ? (
        <p role="status">尚无终端。新建终端后可在当前任务的工作区执行命令。</p>
      ) : null}
      <Select
        aria-label="选择终端"
        value={list.value?.some((one) => one.id === selected?.id) ? selected!.id : null}
        options={(list.value ?? []).map((one, index) => ({
          value: one.id,
          label: `终端 ${index + 1} · ${labels[one.state] ?? '状态不可用'}`,
        }))}
        onChange={(id: string) => {
          const one = list.value?.find((item) => item.id === id);
          if (one) {
            select(one);
          }
        }}
      />
      {selected ? (
        <>
          <p role="status">
            {labels[selected.state] ?? '状态不可用'}
            {selected.fallback ? ' · 原 Shell 不可用，已回退到本机可用 Shell' : ''}
          </p>
          <p className={styles.note}>
            文本模式。输出按原进程保留；需要完整屏幕控制的交互程序请使用系统终端。
          </p>
          {gap ? <p role="status">输出记录可能存在缺口，仅保留最近内容。</p> : null}
          <pre className={styles.output} aria-label="终端输出">
            {terminalText(output) || '暂无输出。'}
          </pre>
          <div className={styles.actions}>
            <InputNumber
              aria-label="终端列数"
              min={1}
              max={1000}
              value={columns}
              onChange={(value) => setColumns(value ?? 80)}
            />
            <InputNumber
              aria-label="终端行数"
              min={1}
              max={1000}
              value={rows}
              onChange={(value) => setRows(value ?? 24)}
            />
            <Button
              disabled={selected.state !== 'running' || operation.pending}
              onClick={() =>
                void operation.run(async () => {
                  await client.callControl('terminal.resize', { ...params, columns, rows });
                })
              }
            >
              调整终端尺寸
            </Button>
          </div>
          <Input.TextArea
            aria-label="终端输入"
            rows={2}
            value={input}
            disabled={selected.state !== 'running' || operation.pending}
            onChange={(event) => setInput(event.target.value)}
          />
          <div className={styles.actions}>
            <Button
              disabled={!input || selected.state !== 'running' || operation.pending}
              onClick={() =>
                void operation.run(async () => {
                  await client.callControl('terminal.write', { ...params, text: `${input}\r` });
                  setInput('');
                  await read();
                })
              }
            >
              发送输入
            </Button>
            <Button
              disabled={selected.state !== 'running' || operation.pending}
              onClick={() =>
                void operation.run(async () => {
                  await client.callControl('terminal.interrupt', params);
                  await read();
                })
              }
            >
              中断
            </Button>
            <Button
              disabled={operation.pending}
              onClick={() =>
                void operation.run(async () => {
                  await client.callControl('terminal.close', params);
                  await read();
                  list.reload();
                })
              }
            >
              关闭终端
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('terminal-workspace', TerminalPane, element, client);
