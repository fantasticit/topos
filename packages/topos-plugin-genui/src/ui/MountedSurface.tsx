import { createUiReactRoot } from '@topos/ui-extension/react';
import type { UiMountContext, UiServices } from '@topos/ui-extension';
import { GenUiView } from './GenUiView.js';
import { parseGenUiDocument, walkGenUiNodes } from '../schema.js';
import type { GenUiDocument, GenUiValue } from '../types.js';

export interface SurfaceScope {
  workspaceId?: string | undefined;
  sessionId?: string | undefined;
}

export function actionFor(services: UiServices, scope: SurfaceScope, document: GenUiDocument) {
  const control = services.control;
  if (!scope.workspaceId || !scope.sessionId || !control) {
    return undefined;
  }
  return async (action: string, values: Readonly<Record<string, GenUiValue>>) => {
    await control.call('@topos/plugin-genui.submit', {
      workspaceId: scope.workspaceId,
      sessionId: scope.sessionId,
      document,
      action,
      values,
    });
  };
}

export function Surface({
  data,
  live,
  scope,
  services,
  identity = 'fence',
}: {
  data: unknown;
  live?: boolean;
  scope: SurfaceScope;
  services: UiServices;
  identity?: string;
}) {
  let document: GenUiDocument;
  try {
    document = parseGenUiDocument(data);
  } catch (error) {
    const failure = error instanceof Error ? error.message : '界面描述无效，请重新生成。';
    return (
      <section aria-label="界面描述">
        <p role="status">{live ? '界面正在生成，完成后可操作。' : failure}</p>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {typeof data === 'string' ? data : JSON.stringify(data, null, 2)}
        </pre>
      </section>
    );
  }
  const action = actionFor(services, scope, document);
  const needsAction = [...walkGenUiNodes(document.items)].some((node) => node.type === 'button');
  const stateKey = JSON.stringify([scope.workspaceId, scope.sessionId, identity, document]);
  return (
    <>
      {live && <p role="status">界面正在生成，完成后可操作。</p>}
      {!live && !action && needsAction && (
        <p role="status">当前界面无法提交。请在桌面端打开原会话后重试。</p>
      )}
      <GenUiView
        key={stateKey}
        document={document}
        disabled={Boolean(live)}
        stateKey={stateKey}
        {...(action ? { onAction: action } : {})}
      />
    </>
  );
}

export function mountFence(container: HTMLElement, input: unknown, context: UiMountContext) {
  const root = createUiReactRoot(container);
  context.onDispose?.(() => root.unmount());
  const render = (value: unknown) => {
    const props = value as SurfaceScope & { code?: unknown; live?: boolean };
    root.render(
      <Surface
        data={props.code}
        live={Boolean(props.live)}
        scope={props}
        services={context.services}
      />,
    );
  };
  render(input);
  return { update: render, dispose: () => root.unmount() };
}
