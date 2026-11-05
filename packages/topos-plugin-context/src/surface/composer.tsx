/**
 * 输入框工具条上的用量入口（`composer-addon` 槽、`popover` 布局，design §23.11）。
 *
 * 平台把这个界面装在浮层里并**常驻**（关着时隐藏而不卸载）：关着的时候也要算、也要上报，
 * 否则触发钮上的圆环恒为 0。这里只做三件接线的事——轮询当前会话、感知浮层开合、上报
 * 进度与高度；什么时候重算、数怎么留，全在 `usage-model.ts`。
 */
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { CONTEXT_USAGE_METHOD } from '../usage-method.js';
import { applyAppearance } from './appearance.js';
import {
  conversationOf,
  createUsageController,
  usageReport,
  type UsageState,
} from './usage-model.js';
import { UsagePanel } from './usage-panel.js';
import './surface.css';

/** 会话事实的轮询间隔。`conversation.current` 只问 App 本地状态，不经后台服务。 */
const CONVERSATION_POLL_MS = 500;

/** iframe 被藏起来时视口塌成 0——浮层开合在这一侧只看得见这一件事。 */
function isShown(): boolean {
  return window.innerWidth > 0 && window.innerHeight > 0;
}

function workspaceIdOf(value: unknown): string | undefined {
  const workspace =
    typeof value === 'object' && value !== null
      ? (value as { readonly workspace?: { readonly id?: unknown } }).workspace
      : undefined;
  return typeof workspace?.id === 'string' ? workspace.id : undefined;
}

function ComposerUsage(props: { readonly client: PluginSurfaceClient }) {
  const { client } = props;
  const [state, setState] = useState<UsageState>({ failed: false });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let disposed = false;
    let workspaceId: string | undefined;
    const controller = createUsageController({
      workspaceId: () => workspaceId,
      read: (params) => client.callControl(CONTEXT_USAGE_METHOD, params),
      onChange: (next) => {
        if (!disposed) {
          setState(next);
          void client.report(usageReport(next.usage)).catch(() => undefined);
        }
      },
    });
    const poll = async () => {
      const [conversation, workspace] = await Promise.all([
        client.call('conversation.current').catch(() => undefined),
        client.call('workspace.current').catch(() => undefined),
      ]);
      if (!disposed) {
        workspaceId = workspaceIdOf(workspace);
        controller.conversation(conversationOf(conversation));
      }
    };
    const onResize = () => controller.visible(isShown());
    void poll();
    const timer = window.setInterval(() => void poll(), CONVERSATION_POLL_MS);
    window.addEventListener('resize', onResize);
    controller.visible(isShown());
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('resize', onResize);
    };
  }, [client]);
  useEffect(() => {
    const element = root.current;
    if (element === null) {
      return;
    }
    // 只在看得见时报高度：藏起来的时候视口是 0，那时量出来的高度是折行到底的假数。
    const observer = new ResizeObserver(() => {
      if (isShown()) {
        void client.report({ height: Math.ceil(element.scrollHeight) }).catch(() => undefined);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [client]);
  return (
    <div ref={root} className="usage-root">
      <UsagePanel state={state} />
    </div>
  );
}

export async function mount(element: HTMLElement): Promise<void> {
  const client = await connectPluginSurface('context-usage');
  applyAppearance(await client.call('appearance.tokens').catch(() => undefined));
  createRoot(element, surfaceRootOptions()).render(<ComposerUsage client={client} />);
}

const root = document.querySelector<HTMLElement>('#root');
if (root !== null) {
  void mount(root).catch(() => {
    root.dataset.surfaceState = 'failed';
  });
}
