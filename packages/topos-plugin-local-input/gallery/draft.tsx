import { createRoot } from 'react-dom/client';
import { useState, type ReactNode } from 'react';
import { Alert, Button, Empty, Skeleton } from 'antd';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import '@topos/ui/shared/theme/tokens.css';
import './preview.css';
export type DraftState = 'main' | 'empty' | 'loading' | 'error' | 'disconnected';
const params = new URLSearchParams(location.search);
export const view = params.get('view') ?? 'settings';
export function Draft(props: { children: (state: DraftState) => ReactNode }) {
  const [state, setState] = useState<DraftState>((params.get('state') ?? 'main') as DraftState);
  const scheme = document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';
  return (
    <SurfaceConfigProvider scheme={scheme}>
      <div className="q4-draft">
        {state === 'loading' ? (
          <Skeleton active={false} paragraph={{ rows: 5 }} />
        ) : (
          <>
            {state === 'error' ? (
              <Alert
                showIcon
                type="error"
                title="操作未完成"
                description="输入已保留，请重试。"
                action={
                  <Button size="small" onClick={() => setState('main')}>
                    重试
                  </Button>
                }
              />
            ) : null}
            {state === 'disconnected' ? (
              <Alert
                showIcon
                type="warning"
                title="尚未连接"
                description="请检查本机配置；当前无法执行此操作。"
              />
            ) : null}
            <div key={state}>{props.children(state)}</div>
          </>
        )}
      </div>
    </SurfaceConfigProvider>
  );
}
export function Blank(props: { title: string; action?: ReactNode }) {
  return (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={props.title}>
      {props.action}
    </Empty>
  );
}
export function mountDraft(element: HTMLElement, node: ReactNode) {
  const root = createRoot(element);
  root.render(node);
  return () => root.unmount();
}
