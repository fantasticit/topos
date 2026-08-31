import { createUiReactRoot } from '@topos/ui-extension/react';
import type { UiMountContext, UiServices } from '@topos/ui-extension';
import { Surface, type SurfaceScope } from './MountedSurface.js';
import { usePanels } from './SessionPanel.js';

interface ToolInput extends SurfaceScope {
  row: { callId?: string; frozen?: boolean; status?: string; preview?: string };
}

function ToolResult({ input, services }: { input: ToolInput; services: UiServices }) {
  const { panels, error, loading, awaiting } = usePanels(input, services, input.row.callId);
  const panel = panels.find((one) => one.id === input.row.callId);
  if (panel) {
    return <Surface data={panel.document} scope={input} services={services} identity={panel.id} />;
  }
  return (
    <section aria-label="交互界面">
      <p role={error ? 'alert' : 'status'}>
        {loading || awaiting ? '正在等待界面保存…' : '暂时无法读取完整界面。请关闭后重新打开会话。'}
      </p>
      <pre style={{ whiteSpace: 'pre-wrap' }}>{input.row.preview}</pre>
    </section>
  );
}

export function mountTool(container: HTMLElement, initial: unknown, context: UiMountContext) {
  const root = createUiReactRoot(container);
  context.onDispose?.(() => root.unmount());
  const render = (value: unknown) => {
    const input = value as ToolInput;
    if (input.row.status === 'failed' || !input.row.frozen) {
      root.render(
        <section aria-label="交互界面">
          <p role="status">
            {input.row.status === 'failed'
              ? '界面生成失败，请调整描述后重试。'
              : '正在生成交互界面…'}
          </p>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{input.row.preview}</pre>
        </section>,
      );
    } else {
      root.render(
        <ToolResult
          key={`${input.workspaceId}:${input.sessionId}:${input.row.callId}`}
          input={input}
          services={context.services}
        />,
      );
    }
  };
  render(initial);
  return { update: render, dispose: () => root.unmount() };
}
