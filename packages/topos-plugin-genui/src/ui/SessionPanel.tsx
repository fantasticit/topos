import { useEffect, useState } from 'react';
import { createUiReactRoot } from '@topos/ui-extension/react';
import type { UiMountContext, UiServices, UiSidePanelState } from '@topos/ui-extension';
import { parseGenUiDocument } from '../schema.js';
import type { GenUiPanel } from '../panels.js';
import { Surface, type SurfaceScope } from './MountedSurface.js';

export function usePanels(scope: SurfaceScope, services: UiServices, callId?: string) {
  const [panels, setPanels] = useState<readonly GenUiPanel[]>([]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [awaiting, setAwaiting] = useState(false);
  useEffect(() => {
    let active = true;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = 250;
    setPanels([]);
    setError(false);
    setLoading(true);
    setAwaiting(false);
    if (!scope.workspaceId || !scope.sessionId) {
      setLoading(false);
      return;
    }
    const reload = async () => {
      clearTimeout(timer);
      const current = ++generation;
      try {
        if (!services.control) {
          throw new Error('控制接口不可用');
        }
        const result = (await services.control.call('@topos/plugin-genui.panels', {
          workspaceId: scope.workspaceId,
          sessionId: scope.sessionId,
          ...(callId === undefined ? {} : { callId }),
        })) as { panels: GenUiPanel[]; pending?: string[] };
        const next = result.panels.map((one) => ({
          id: one.id,
          document: parseGenUiDocument(one.document),
        }));
        if (active && generation === current) {
          setPanels(next);
          setError(false);
          setAwaiting(Boolean(result.pending?.length));
          if (result.pending?.length) {
            timer = setTimeout(() => {
              void reload();
            }, delay);
            delay = Math.min(delay * 2, 8000);
          }
        }
      } catch {
        if (active && generation === current) {
          setError(true);
          setAwaiting(false);
        }
      } finally {
        if (active && generation === current) {
          setLoading(false);
        }
      }
    };
    const off = services.events?.subscribe(scope.sessionId, (frame) => {
      // 单工具finished可能早于整批结果落盘；后续消息边界及运行落定必须补读。
      const boundary = frame.event.type === 'message.end' || frame.event.type === 'run.finished';
      const generated = frame.event.type === 'tool.finished' && frame.event.name === 'genui_render';
      if (!frame.replay && (boundary || generated)) {
        void reload();
      }
    });
    void reload();
    return () => {
      active = false;
      clearTimeout(timer);
      off?.();
    };
  }, [scope.workspaceId, scope.sessionId, services, callId]);
  return { panels, error, loading, awaiting };
}

function SessionPanel({ scope, services }: { scope: SurfaceScope; services: UiServices }) {
  const { panels, error, loading, awaiting } = usePanels(scope, services);
  const [selected, setSelected] = useState<string>();
  const current = panels.find((one) => one.id === selected) ?? panels.at(-1);
  return (
    <section style={{ padding: 16, overflow: 'auto', minWidth: 0 }} aria-label="交互界面">
      <h2 style={{ fontSize: '1rem' }}>交互界面</h2>
      {loading && <p role="status">正在读取会话界面…</p>}
      {!loading && awaiting && <p role="status">正在等待工具结果保存…</p>}
      {error && <p role="alert">会话界面读取失败。请关闭侧栏后重新打开。</p>}
      {!loading && !awaiting && !error && panels.length === 0 && (
        <p>当前会话尚未生成交互界面。请在对话中描述需要的表单、自测或数据视图。</p>
      )}
      {panels.length > 1 && (
        <label>
          选择界面
          <select value={current?.id} onChange={(event) => setSelected(event.target.value)}>
            {panels.map((one, index) => (
              <option key={one.id} value={one.id}>
                {one.document.title ?? `界面 ${index + 1}`}
              </option>
            ))}
          </select>
        </label>
      )}
      {current && (
        <Surface data={current.document} identity={current.id} scope={scope} services={services} />
      )}
    </section>
  );
}

export function mountPanel(container: HTMLElement, input: unknown, context: UiMountContext) {
  const root = createUiReactRoot(container);
  context.onDispose?.(() => root.unmount());
  const render = (value: unknown) => {
    const scope = value as SurfaceScope;
    root.render(
      <SessionPanel
        key={`${scope.workspaceId}:${scope.sessionId}`}
        scope={scope}
        services={context.services}
      />,
    );
  };
  render(input);
  return { update: render, dispose: () => root.unmount() };
}

export function mountLauncher(container: HTMLElement, input: unknown) {
  let panel = (input as { panel?: UiSidePanelState }).panel;
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '交互界面';
  button.setAttribute('aria-label', '打开交互界面');
  const open = () => panel?.open();
  button.addEventListener('click', open);
  container.append(button);
  panel?.setAvailable(true);
  return {
    update(value: unknown) {
      panel = (value as { panel?: UiSidePanelState }).panel;
      panel?.setAvailable(true);
    },
    dispose() {
      button.removeEventListener('click', open);
      button.remove();
    },
  };
}
