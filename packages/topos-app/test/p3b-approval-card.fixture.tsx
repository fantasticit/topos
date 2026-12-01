/**
 * P3-B 浏览器夹具：真实 `ComposerAnswer → ComposerPermissionAnswer` 链上，执行方发起的审批卡（R01）。
 * 查询参数：`scheme=light|dark`、`icon`（有声明的品牌图标）、`long`（超长名字）、
 * `category=command|file-write|network|tool|command-input`、`main`（平台主循环发起，作对照）。
 * 只用中性样本与自绘的示例图标，不连宿主。
 */
import 'antd/dist/reset.css';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import type { PermissionCategory, PermissionRequest } from '@topos/core/protocol';
import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/ui-material.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;

const svg = (fill: string) =>
  `data:image/svg+xml;base64,${btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${fill}"/></svg>`,
  )}`;
const icons = new Map([['seed-a', { src: svg('#4f6bed'), darkSrc: svg('#c9d3ff') }]]);
const name = query.has('long') ? '示例执行方'.repeat(12) : '示例执行方';
const category = (query.get('category') ?? 'command') as PermissionCategory;
const command = 'ls ../shared';

const request: PermissionRequest = {
  type: 'permission',
  callId: 'native-1',
  toolName: 'fixture-tool-name',
  command,
  violation: {
    kind: 'command.exact',
    shell: 'bash',
    command,
    cwd: '/workspace/project',
    sandboxMode: 'workspace-write',
  },
  approvalMode: 'standard',
  candidates: [{ id: 'allow-call', action: 'allow', scope: 'call' }],
  target: {
    kind: 'command',
    shell: 'bash',
    cwd: '/workspace/project',
    sandboxMode: 'workspace-write',
    commandHash: 'a'.repeat(64),
  },
  ...(query.has('main')
    ? {}
    : {
        category,
        requester: {
          name,
          product: query.has('icon') ? 'seed-a' : 'seed-missing',
          pluginId: '@fixture/a',
        },
      }),
};

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <BrandIconProvider icons={icons}>
      <div data-p3b-page>
        <div data-p3b-composer>
          <ComposerAnswer
            pending={{ id: 'approval-fixture', request }}
            onAnswer={(payload) => {
              document.documentElement.dataset['p3bAnswer'] = JSON.stringify(payload);
            }}
          />
        </div>
      </div>
    </BrandIconProvider>
  </ConfigProvider>,
);
