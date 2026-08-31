import { useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import { PanelsTopLeft, RotateCw, X } from 'lucide-react';
import { createUiAntdRoot as createUiReactRoot } from '@topos/ui-extension/antd';
import type { UiMountContext, UiServices, UiSidePanelState } from '@topos/ui-extension';
import { parseGenUiDocument } from '../schema.js';
import type { GenUiPanel } from '../panels.js';
import { Surface, type SurfaceScope } from './MountedSurface.js';

export function usePanels(scope: SurfaceScope, services: UiServices, callId?: string) {
  const [panels, setPanels] = useState<readonly GenUiPanel[]>([]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [awaiting, setAwaiting] = useState(false);
  const [revision, setRevision] = useState(0);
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
  }, [scope.workspaceId, scope.sessionId, services, callId, revision]);
  return { panels, error, loading, awaiting, retry: () => setRevision((value) => value + 1) };
}

function SessionPanel({
  scope,
  services,
  state,
}: {
  scope: SurfaceScope & { panel?: UiSidePanelState };
  services: UiServices;
  state: ReturnType<typeof usePanels>;
}) {
  const { panels, error, loading, awaiting, retry } = state;
  const [selected, setSelected] = useState<string>();
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => closeButton.current?.focus(), []);
  const current = panels.find((one) => one.id === selected) ?? panels.at(-1);
  return (
    <section
      className="topos-genui-panel"
      aria-label="交互界面"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          scope.panel?.close();
        }
      }}
    >
      <header className="topos-genui-panel-header">
        <h2>交互界面</h2>
        <Button
          ref={closeButton}
          type="text"
          aria-label="关闭交互界面"
          title="关闭交互界面"
          icon={<X size={16} />}
          onClick={() => scope.panel?.close()}
        />
      </header>
      <div className="topos-genui-panel-body">
        {loading && <p role="status">正在读取会话界面…</p>}
        {!loading && awaiting && <p role="status">正在等待工具结果保存…</p>}
        {error && (
          <div role="alert">
            <p>会话界面读取失败，后台服务未返回可用数据。请重试，或关闭侧栏后重新连接。</p>
            <Button onClick={retry}>重试</Button>
          </div>
        )}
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
          <Surface
            data={current.document}
            identity={current.id}
            scope={scope}
            services={services}
          />
        )}
      </div>
    </section>
  );
}

export function mountPanel(container: HTMLElement, input: unknown, context: UiMountContext) {
  const root = createUiReactRoot(container, context.services.appearance);
  const render = (value: unknown) => {
    const scope = value as SurfaceScope;
    root.render(
      <PanelSurface
        key={`${scope.workspaceId}:${scope.sessionId}`}
        scope={scope}
        services={context.services}
      />,
    );
  };
  render(input);
  return { update: render, dispose: () => root.unmount() };
}

function PanelSurface(props: {
  scope: SurfaceScope & { panel?: UiSidePanelState };
  services: UiServices;
}) {
  const state = usePanels(props.scope, props.services);
  const { panels, awaiting, error, retry } = state;
  const panel = useRef(props.scope.panel);
  panel.current = props.scope.panel;
  const available = panels.length > 0 || awaiting || error;
  useEffect(() => {
    panel.current?.setAvailable(available);
  }, [available]);
  if (props.scope.panel?.isOpen !== false) {
    return <SessionPanel scope={props.scope} services={props.services} state={state} />;
  }
  if (!available) {
    return null;
  }
  const retryOnly = error && panels.length === 0;
  return (
    <Button
      className="topos-genui-launcher"
      type="text"
      aria-label={retryOnly ? '重试交互界面' : '打开交互界面'}
      title={retryOnly ? '交互界面读取失败，点击重试' : '打开交互界面'}
      icon={retryOnly ? <RotateCw size={16} /> : <PanelsTopLeft size={16} />}
      onClick={() => (retryOnly ? retry() : panel.current?.open())}
    />
  );
}

// 使用同一个挂载函数，宿主切换开关时只更新输入，不重建订阅和已加载内容。
export const mountLauncher = mountPanel;
