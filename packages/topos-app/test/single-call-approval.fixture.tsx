/**
 * 预览夹具：真实 `ComposerAnswer → ComposerPermissionAnswer` 链上，单次放行与操作说明的审批卡。
 * 查询参数：`scheme=light|dark`；`frame=` 三选一——
 * - `many`：多候选的普通卡（对照，带工具展示名，没有单次放行标记与操作说明）；
 * - `once`：只有「允许一次」、带单次放行标记与操作说明的卡；
 * - `requester`：执行方发起的越界申请卡（带请求方与类别，带单次放行标记，没有操作说明）。
 * `long` 给操作说明一段超长内容，看窄窗下换行。只用中性样本，不连宿主。
 */
import 'antd/dist/reset.css';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import type { PermissionRequest } from '@topos/core/protocol';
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

const target = { kind: 'network', protocol: 'http', host: '127.0.0.1', port: 8080 } as const;
const base = {
  type: 'permission',
  callId: 'call-1',
  toolName: 'fixture_tool_a',
  toolTitle: '示例工具甲',
  violation: { kind: 'network.egress', host: '127.0.0.1', port: 8080, protocol: 'http' },
  target,
} as const satisfies PermissionRequest;

const action = query.has('long') ? '示例操作甲'.repeat(16) : '示例操作甲';
const command = 'ls ../shared';

const frames: Record<string, PermissionRequest> = {
  many: {
    ...base,
    approvalMode: 'standard',
    candidates: [
      { id: 'allow-call', action: 'allow', scope: 'call' },
      { id: 'allow-session', action: 'allow', scope: 'session', matcher: target },
      { id: 'allow-workspace', action: 'allow', scope: 'workspace', matcher: target },
      { id: 'deny-call', action: 'deny', scope: 'call' },
      { id: 'deny-workspace', action: 'deny', scope: 'workspace', matcher: target },
    ],
  },
  once: {
    ...base,
    approvalMode: 'autonomous',
    action,
    userOnce: true,
    candidates: [{ id: 'allow-call', action: 'allow', scope: 'call' }],
  },
  requester: {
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
    userOnce: true,
    candidates: [{ id: 'allow-call', action: 'allow', scope: 'call' }],
    target: {
      kind: 'command',
      shell: 'bash',
      cwd: '/workspace/project',
      sandboxMode: 'workspace-write',
      commandHash: 'a'.repeat(64),
    },
    category: 'command',
    requester: { name: '示例执行方', product: 'seed-a', owner: '@fixture/a' },
  },
};
const request = frames[query.get('frame') ?? 'once'] ?? frames['once']!;

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <BrandIconProvider icons={icons}>
      <div data-fixture-page>
        <div data-fixture-composer>
          <ComposerAnswer
            pending={{ id: 'approval-fixture', request }}
            onAnswer={(payload) => {
              document.documentElement.dataset['fixtureAnswer'] = JSON.stringify(payload);
            }}
          />
        </div>
      </div>
    </BrandIconProvider>
  </ConfigProvider>,
);
