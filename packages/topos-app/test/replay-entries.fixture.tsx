/**
 * 诊断页回放条目的前后对照页（硬切 C1，design §23.11）。
 *
 * `?scheme=light|dark`。条目由 `window.__TOPOS_REPLAY_ENTRIES__` 注入（浏览器用例从
 * `TOPOS_REPLAY_ENTRIES_FILE` 读出一份 JSON 塞进来）；缺席时用一组中性合成条目。平台包里
 * 不写任何插件的条目形状——做前后对照时，分段之前与之后各自的条目由命令行传入
 * （命令见 design §23.11）。同一组事件在两边各截一张图，像素一致即等价。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import type { ReplayEntry } from '@topos/core/observability';

import { ReplayEntryRow } from '@/features/diagnostics/ui/ReplayEntryRow.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const SYNTHETIC: readonly ReplayEntry[] = [
  {
    kind: 'presented',
    seq: 3,
    eventType: 'extension',
    extType: 'plugin.p_eA.card',
    owner: 'p_eA',
    display: {
      tag: '合成记录',
      title: '合成标题',
      summary: '一行摘要',
      blocks: [{ kind: 'text', text: '合成正文\n第二行' }],
    },
  },
];

const injected = (window as { __TOPOS_REPLAY_ENTRIES__?: readonly ReplayEntry[] })
  .__TOPOS_REPLAY_ENTRIES__;
const entries = injected ?? SYNTHETIC;

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <main data-replay-entries-shot style={{ width: 720, padding: 24 }}>
      {entries.map((entry) => (
        <ReplayEntryRow key={`${entry.kind}-${entry.seq}`} entry={entry} />
      ))}
    </main>
  </ConfigProvider>,
);
