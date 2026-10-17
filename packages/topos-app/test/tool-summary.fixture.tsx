/**
 * 工具调用摘要的前后对照页（design §23.8，G2 / U4）。
 *
 * `?scheme=light|dark&names=<装载名>,<启动名>&icon=<图标键>`；名字与图标缺省为合成值——
 * 平台包里不写任何插件的工具名，做前后对照时由命令行经 `TOPOS_TOOL_SUMMARY_QUERY`
 * 传入真实 owner 的工具名与图标（命令见 design §23.8）。两张卡用真实帧链喂出来：装载走流式入参（回执先于入参），
 * 启动走一次给全（入参先于回执）。帧里同时带着 owner 的展示回执——切片之前的代码
 * 不认回执里的摘要规格、靠 App 内置表出摘要；切片之后只认规格。同一份帧在两边各截
 * 一张图，像素一致即等价。`tool-summary.browser.test.ts` 在设了
 * `TOPOS_TOOL_SUMMARY_SHOTS=<目录>` 时写图。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { toolPresentationReceiptPayload, type ServerFrame } from '@topos/core/protocol';

import { applyEnvelope, emptyLive } from '@/app/composition/live-state.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const SUMMARY = { from: 'input', fields: ['name'] };
const [loadName = 'synthetic_load', startName = 'synthetic_start'] = (query.get('names') ?? '')
  .split(',')
  .filter(Boolean);
const icon = query.get('icon') ?? 'puzzle';
const TOOLS = [
  { callId: 'load', name: loadName, title: '示例读取工具', kind: 'read', streamed: true },
  { callId: 'start', name: startName, title: '示例写入工具', kind: 'write', streamed: false },
] as const;

function frame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'shot', seq, ts: seq, kind: 'event', event } as unknown as ServerFrame;
}

function framesOf(): readonly ServerFrame[] {
  return TOOLS.flatMap((tool, index) => {
    const base = index * 10 + 1;
    const input = { name: '发布评审' };
    const receipt = frame(base + 1, {
      ...toolPresentationReceiptPayload({
        callId: tool.callId,
        uiPresentation: { title: tool.title, tone: 'cyan', icon, summary: SUMMARY },
      } as never),
    });
    const started = frame(base + 2, {
      type: 'tool.started',
      callId: tool.callId,
      kind: tool.kind,
      name: tool.name,
      input,
    });
    const finished = frame(base + 3, {
      type: 'tool.finished',
      callId: tool.callId,
      kind: tool.kind,
      name: tool.name,
      status: 'ok',
    });
    return tool.streamed
      ? [
          frame(base, { type: 'tool.pending', callId: tool.callId, name: tool.name, bytes: 9 }),
          receipt,
          started,
          finished,
        ]
      : [{ ...started, seq: base }, receipt, finished];
  });
}

const state = applyEnvelope(emptyLive(), { type: 'frames', sessionId: 'shot', frames: framesOf() });
const rows = state.transcripts['shot']?.rows ?? [];

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <main data-tool-summary-shot style={{ width: 640, padding: 24, display: 'grid', gap: 8 }}>
      {rows.map((row) => (
        <ProcessCard key={row.id} row={row} />
      ))}
    </main>
  </ConfigProvider>,
);
