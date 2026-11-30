import { useEffect, useRef, useState } from 'react';
import { Terminal as Xterm, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Dropdown } from 'antd';
import { bindTerminalClipboard } from './terminal-clipboard.js';
import type { PluginSurfaceClient } from './surface-basis.js';
import '@xterm/xterm/css/xterm.css';
import styles from './terminal.module.css';
export interface TerminalDescriptor {
  id: string;
  generation: string;
  workspaceId: string;
  sessionId: string;
  state: string;
  exitCode?: number | null;
  failureReason?: string;
  failureKind?: string;
  fallback?: boolean;
}
interface Output extends TerminalDescriptor {
  chunks: { sequence: number; text: string }[];
  sequence: number;
  gap: boolean;
}
/** 通过浏览器解析主题变量，避免向第三方渲染器传入未解析的 CSS 变量。 */
function appearance(element: HTMLElement) {
  const probe = document.createElement('span');
  element.append(probe);
  const color = (token: string) => {
    probe.style.color = `hsl(var(--${token}))`;
    return getComputedStyle(probe).color;
  };
  const theme: ITheme = {
    background: 'transparent',
    foreground: color('foreground'),
    cursor: color('foreground'),
    cursorAccent: color('card'),
    selectionBackground: color('border'),
  };
  const colors = [
    'foreground',
    'tone-rose',
    'tone-green',
    'tone-amber',
    'tone-blue',
    'tone-rose',
    'tone-blue',
    'foreground',
  ];
  const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const;
  names.forEach((name, index) => {
    theme[name] = color(colors[index]!);
    const bright = `bright${name[0]!.toUpperCase()}${name.slice(1)}` as
      | 'brightBlack'
      | 'brightRed'
      | 'brightGreen'
      | 'brightYellow'
      | 'brightBlue'
      | 'brightMagenta'
      | 'brightCyan'
      | 'brightWhite';
    theme[bright] = theme[name];
  });
  const computed = getComputedStyle(element);
  const fontFamily = computed.getPropertyValue('--font-mono').trim() || 'monospace';
  const fontSize = Number.parseFloat(computed.getPropertyValue('--code-size')) || 13;
  probe.remove();
  return { theme, fontFamily, fontSize };
}
interface TerminalScreenProps {
  terminal: TerminalDescriptor;
  client: PluginSurfaceClient;
  active: boolean;
  update(value: TerminalDescriptor): void;
  fail(reason: string): void;
}
/** 首次可见时才测量字形；之后切换标签保留屏幕、滚动和选区。 */
export function TerminalScreen(props: TerminalScreenProps) {
  const [visited, setVisited] = useState(props.active);
  useEffect(() => {
    if (props.active) {
      setVisited(true);
    }
  }, [props.active]);
  return visited ? <LiveTerminal {...props} /> : null;
}
function LiveTerminal({ terminal, client, active, update, fail }: TerminalScreenProps) {
  const root = useRef<HTMLDivElement>(null);
  const emulator = useRef<Xterm | null>(null);
  const visible = useRef(active);
  visible.current = active;
  const running = useRef(terminal.state === 'running');
  running.current = terminal.state === 'running';
  const callbacks = useRef({ update, fail });
  callbacks.current = { update, fail };
  const [gap, setGap] = useState(false);
  const [clipboardError, setClipboardError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const clipboard = useRef<ReturnType<typeof bindTerminalClipboard> | null>(null);
  useEffect(() => {
    const element = root.current!;
    const term = new Xterm({
      ...appearance(element),
      allowTransparency: true,
      scrollback: 10000,
      cursorBlink: false,
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    emulator.current = term;
    term.loadAddon(fit);
    term.open(element);
    const clipboardBinding = bindTerminalClipboard(
      term,
      element,
      () => visible.current && running.current,
      setClipboardError,
      () => setMenuOpen(true),
    );
    clipboard.current = clipboardBinding;
    let disposed = false;
    let sequence = 0;
    let timer: ReturnType<typeof setTimeout>;
    let queue = Promise.resolve();
    const params = {
      workspaceId: terminal.workspaceId,
      sessionId: terminal.sessionId,
      id: terminal.id,
      generation: terminal.generation,
    };
    const send = (method: string, extra: Record<string, unknown>) => {
      queue = queue
        .then(async () => {
          if (!disposed && running.current) {
            await client.callControl(method, { ...params, ...extra });
          }
        })
        .catch((error: unknown) => {
          if (!disposed) {
            running.current = false;
            callbacks.current.fail(
              error instanceof Error ? error.message : '终端连接失败，请重试。',
            );
          }
        });
    };
    const data = term.onData((text) => {
      if (visible.current) {
        send('terminal.write', { text });
      }
    });
    const resize = term.onResize(({ cols, rows }) =>
      send('terminal.resize', { columns: cols, rows }),
    );
    const sync = () => {
      if (disposed || !visible.current || element.clientWidth === 0 || element.clientHeight === 0) {
        return;
      }
      fit.fit();
    };
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    const refreshTheme = () => {
      if (!disposed) {
        term.options = appearance(element);
        sync();
      }
    };
    const theme = new MutationObserver(refreshTheme);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-scheme'],
    });
    const poll = async () => {
      try {
        if (!disposed && visible.current && !document.hidden) {
          sync();
          const result = (await client.callControl('terminal.read', {
            ...params,
            afterSequence: sequence,
          })) as Output;
          if (disposed) {
            return;
          }
          if (result.gap) {
            setGap(true);
          }
          result.chunks.forEach((chunk) => term.write(chunk.text));
          sequence = result.sequence;
          callbacks.current.update(result);
        }
      } catch (error) {
        if (!disposed) {
          callbacks.current.fail(error instanceof Error ? error.message : '终端读取失败，请重试。');
        }
        return;
      }
      if (!disposed) {
        timer = setTimeout(() => void poll(), 250);
      }
    };
    void document.fonts?.ready.then(() => {
      if (!disposed) {
        sync();
      }
    });
    sync();
    send('terminal.resize', { columns: term.cols, rows: term.rows });
    if (visible.current) {
      term.focus();
    }
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      observer.disconnect();
      theme.disconnect();
      data.dispose();
      resize.dispose();
      clipboardBinding.dispose();
      clipboard.current = null;
      emulator.current = null;
      term.dispose();
    };
  }, [client, terminal.id, terminal.generation, terminal.workspaceId, terminal.sessionId]);
  useEffect(() => {
    if (active) {
      emulator.current?.focus();
    }
  }, [active]);
  return (
    <div className={styles.screen} hidden={!active}>
      {terminal.fallback ? (
        <p role="status" className={styles.gap}>
          原命令解释器不可用，已使用本机可用的命令解释器。
        </p>
      ) : null}
      {gap ? (
        <p role="status" className={styles.gap}>
          输出记录存在缺口，仅保留最近内容。
        </p>
      ) : null}
      {clipboardError ? (
        <p role="alert" className={styles.gap}>
          {clipboardError}
        </p>
      ) : null}
      <Dropdown
        trigger={['contextMenu']}
        autoFocus
        open={active && menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open);
          if (!open && visible.current) {
            emulator.current?.focus();
          }
        }}
        menu={{
          items: [
            { key: 'copy', label: '复制', disabled: !emulator.current?.getSelection() },
            { key: 'paste', label: '粘贴', disabled: terminal.state !== 'running' },
          ],
          onClick: ({ key }) => {
            if (key === 'copy') {
              clipboard.current?.copy();
            }
            if (key === 'paste') {
              clipboard.current?.paste();
            }
            setMenuOpen(false);
            emulator.current?.focus();
          },
        }}
      >
        <div ref={root} className={styles.viewport} aria-label="交互式终端" />
      </Dropdown>
    </div>
  );
}
