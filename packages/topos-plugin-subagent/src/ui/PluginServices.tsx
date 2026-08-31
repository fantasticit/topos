import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { UiServices, UiAvatarInput, UiAvatar } from '@topos/ui-extension';
import { AgentIcon } from './AgentIcon.js';
import { Markdown } from './Markdown.js';

const Context = createContext<{ services: UiServices; owner: string }>({
  services: {},
  owner: '@topos/plugin-subagent',
});
export function usePluginServices(): UiServices {
  return useContext(Context).services;
}
export function PluginServicesProvider(props: {
  services: UiServices;
  owner?: string;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ services: props.services, owner: props.owner ?? '@topos/plugin-subagent' }),
    [props.services, props.owner],
  );
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

export function PluginMarkdown(props: { text: string; live?: boolean | undefined }) {
  return <Markdown {...props} service={useContext(Context).services.markdown} />;
}

export function PluginAvatar(props: {
  avatar?: { id: string; path: string } | undefined;
  agent?: string | undefined;
  icon: string;
  tone?: string | undefined;
  size?: number | undefined;
  fill?: boolean | undefined;
}) {
  const context = useContext(Context);
  const service = context.services.avatar;
  const node = useRef<HTMLSpanElement>(null);
  const handle = useRef<ReturnType<UiAvatar['mount']> | undefined>(undefined);
  const input = useMemo<UiAvatarInput>(
    () => ({
      reference: props.avatar === undefined ? undefined : { owner: context.owner, ...props.avatar },
      agent: props.agent,
      icon: props.icon,
      tone: props.tone ?? 'slate',
      size: props.size,
      fill: props.fill,
    }),
    [context.owner, props.avatar, props.agent, props.icon, props.tone, props.size, props.fill],
  );
  const latest = useRef(input);
  latest.current = input;
  useEffect(() => {
    if (node.current === null || service === undefined) {
      return;
    }
    const mounted = service.mount(node.current, latest.current);
    handle.current = mounted;
    return () => {
      handle.current = undefined;
      mounted.dispose();
    };
  }, [service]);
  useEffect(() => {
    handle.current?.update(input);
  }, [input]);
  return (
    <span
      ref={node}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 'inherit',
        overflow: 'hidden',
        ...(props.fill === true ? { width: '100%', height: '100%' } : {}),
      }}
    >
      {service === undefined ? <AgentIcon icon={props.icon} size={props.size} /> : null}
    </span>
  );
}
