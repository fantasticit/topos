import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  createPresentationRegistry,
  createUiExtensionRegistry,
  createUiModuleHost,
  type UiContribution,
  type UiScope,
  type UiSlotName,
  type UiServicesFactory,
} from '@topos/ui-extension';
import { createUiMountController } from './ui-mount-controller.js';
import { BUILTIN_UI_MODULES } from '@topos/builtin-plugins/ui';

import { reportUiActivationFailure, reportUiActivationWarning } from './ui-activation-failures.js';
import { AGENT_ICON_KEYS } from './agent-icon-keys.js';
export { appUiActivationFailures, appUiActivationWarnings } from './ui-activation-failures.js';
const observerOptions = {
  onObserverError(error: unknown) {
    reportUiActivationFailure(
      'topos.app:observer',
      error instanceof Error ? error.message : String(error),
    );
  },
};
export const appUiExtensions = createUiExtensionRegistry(observerOptions);
export const appPresentations = createPresentationRegistry({
  ...observerOptions,
  hostIconKeys: AGENT_ICON_KEYS,
  onIconWarning(owner, key) {
    reportUiActivationWarning(
      owner,
      `插件图标“${key}”未定义，已使用默认图标，其他功能不受影响。请检查插件呈现清单并更新插件。`,
    );
  },
});

export const appUiModuleHost: ReturnType<typeof createUiModuleHost> = createUiModuleHost(
  appUiExtensions,
  appPresentations,
  (owner, error) => {
    reportUiActivationFailure(owner, error);
  },
);
for (const module of BUILTIN_UI_MODULES) {
  void appUiModuleHost.install(module).ready.catch(() => undefined);
}

/** 订阅注册表变化，并按当前作用域读取一个座位。 */
export function usePresentationRevision(): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const off = appPresentations.subscribe(() => setRevision((value) => value + 1));
    setRevision((value) => value + 1);
    return off;
  }, []);
  return revision;
}

export function useUiContributions<S extends UiSlotName>(
  slot: S,
  scope: UiScope = 'session',
): readonly UiContribution<S>[] {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const off = appUiExtensions.subscribe(() => setRevision((value) => value + 1));
    setRevision((value) => value + 1);
    return off;
  }, []);
  return useMemo(() => {
    // 版本通知使相同座位的缓存快照失效，其余渲染保持数组身份。
    void revision;
    return appUiExtensions.list(slot, scope);
  }, [slot, scope, revision]);
}

/** React 只提供容器和生命周期，插件的 mount 实现可以使用任意 UI 框架。 */
export function PluginMountPoint(props: {
  readonly contribution: Pick<UiContribution, 'owner' | 'id' | 'mount'>;
  readonly input?: unknown;
  readonly services?: UiServicesFactory | undefined;
  readonly fallback?: ReactNode;
  readonly inline?: boolean | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const { contribution, input, services } = props;
  const controller = useRef<ReturnType<typeof createUiMountController> | undefined>(undefined);
  const inputRef = useRef(input);
  inputRef.current = input;
  const { owner, id, mount } = contribution;
  const idRef = useRef(id);
  idRef.current = id;
  useEffect(() => {
    const node = root.current;
    if (node === null) {
      return;
    }
    setFailed(false);
    const mounted = createUiMountController(
      node,
      { owner, id: idRef.current, mount },
      services,
      () => setFailed(true),
    );
    controller.current = mounted;
    mounted.update(inputRef.current);
    return () => {
      mounted.dispose();
      controller.current = undefined;
    };
  }, [owner, mount, services]);
  useEffect(() => {
    controller.current?.update(input);
  }, [input]);
  return (
    <>
      <div
        ref={root}
        style={props.inline === true ? { display: 'contents' } : undefined}
        hidden={failed}
        data-plugin-owner={contribution.owner}
        data-plugin-view={contribution.id}
      />
      {failed ? (props.fallback ?? <div data-plugin-fallback={contribution.id} />) : null}
    </>
  );
}

/** 非 keyed 座位的通用宿主；排序、作用域和生命周期都由注册表统一处理。 */
export function PluginSlotOutlet<S extends UiSlotName>(props: {
  readonly slot: S;
  readonly scope?: UiScope;
  readonly input?: unknown;
  readonly services?: UiServicesFactory | undefined;
}) {
  const contributions = useUiContributions(props.slot, props.scope ?? 'session');
  return contributions.map((contribution) => (
    <PluginMountPoint
      key={`${contribution.owner}:${contribution.id}`}
      contribution={contribution}
      input={props.input}
      {...(props.services === undefined ? {} : { services: props.services })}
    />
  ));
}

export function PluginRouteOutlet(props: {
  readonly route: string;
  readonly input?: unknown;
  readonly services?: UiServicesFactory | undefined;
}) {
  const routes = useUiContributions('panes.route');
  const route = routes.find((one) => one.key === props.route);
  return route === undefined ? null : (
    <PluginMountPoint
      contribution={route}
      input={props.input}
      {...(props.services === undefined ? {} : { services: props.services })}
    />
  );
}

export function pluginRouteTitle(route: string): string | undefined {
  return appUiExtensions.keyed('panes.route', route)?.title;
}
