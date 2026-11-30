import { Terminal } from '@xterm/xterm';
import { createRoot } from 'react-dom/client';
import { TerminalPane } from '@/surface/terminal-workspace.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import './r27a.css';
const runId = new URLSearchParams(location.search).get('runId') ?? crypto.randomUUID();
const capture = {
  runId,
  ready: false,
  output: '',
  terminals: [] as Terminal[],
  get activeTerminal(): Terminal | undefined {
    return this.terminals.find((term) => (term.element?.getBoundingClientRect().width ?? 0) > 0);
  },
  writes: [] as string[],
  sizes: [] as { columns: number; rows: number }[],
};
Object.assign(window, { r27a: capture });
// 仅夹具暴露真实实例，用公开 getSelection 校验复制；生产无调试入口。
const open = Terminal.prototype.open;
Terminal.prototype.open = function (parent: HTMLElement) {
  capture.terminals.push(this);
  return open.call(this, parent);
};
const client = {
  call: async () => ({ authorized: !new URLSearchParams(location.search).has('deny') }),
  callControl: async (method: string, params?: Record<string, unknown>) => {
    const response = await fetch('/__r27a/control', {
      method: 'POST',
      body: JSON.stringify({ runId, method, params }),
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error);
    }
    if (method === 'terminal.read') {
      capture.output += result.chunks.map((chunk: { text: string }) => chunk.text).join('');
    }
    if (method === 'terminal.write') {
      capture.writes.push(String(params!.text));
    }
    if (method === 'terminal.resize') {
      capture.sizes.push({ columns: Number(params!.columns), rows: Number(params!.rows) });
    }
    return result;
  },
  report: async () => {
    capture.ready = true;
  },
} as unknown as PluginSurfaceClient;
createRoot(document.getElementById('root')!).render(
  <SurfaceConfigProvider scheme="light">
    <TerminalPane client={client} workspaceId={runId} workspaceName="终端验收" sessionId={runId} />
  </SurfaceConfigProvider>,
);
