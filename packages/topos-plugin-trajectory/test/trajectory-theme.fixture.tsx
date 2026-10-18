import type { SessionReplay } from '@topos/core/observability';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { mountTrajectorySurface } from '@/surface/standalone.js';

/* 应用的明暗由页面参数给出，模拟宿主 `applyAppearance` 写在根节点上的 `data-scheme`。 */
const params = new URLSearchParams(window.location.search);
document.documentElement.dataset['scheme'] = params.get('app') === 'dark' ? 'dark' : 'light';

const replay: SessionReplay = {
  events: 4,
  runs: [
    {
      runId: 'run-theme',
      status: 'ok',
      turns: 1,
      steps: 2,
      durationMs: 4_200,
      warnings: [],
      entries: [
        { kind: 'system-prompt', seq: 1, at: 1_000, text: '## 运行时\n你在一个运行环境里工作。' },
        {
          kind: 'assistant',
          seq: 2,
          at: 1_100,
          durationMs: 30,
          text: '一条模型记录',
          toolCalls: [],
        },
      ],
    },
  ],
};

const root = document.getElementById('root');
if (root === null) {
  throw new Error('缺少轨迹明暗夹具根节点');
}
const surface = document.createElement('div');
surface.dataset['pluginSurfaceRoot'] = 'trajectory';
surface.style.height = '100%';
root.append(surface);

/* 走真实的嵌入入口（`mountTrajectorySurface` + 宿主给的 client），不自己拼 ConfigProvider。 */
const client = {
  call: async (method: string) => {
    if (method === 'conversation.current') {
      return { sessionId: 'theme-session', title: '会话', pulse: 0 };
    }
    if (method === 'conversation.replay') {
      return { replay };
    }
    return undefined;
  },
  report: async () => undefined,
  close: () => undefined,
} as unknown as PluginSurfaceClient;

void mountTrajectorySurface(surface, client);
