import { createContext, useContext, useEffect, useRef } from 'react';
import { ListChecks } from 'lucide-react';
import type { UiAvatarInput, UiServices } from '@topos/ui-extension';

export const DockServices = createContext<UiServices>({});
export function DockAvatar(props: UiAvatarInput) {
  const services = useContext(DockServices);
  const node = useRef<HTMLSpanElement>(null);
  const input = useRef(props);
  input.current = props;
  const handle = useRef<ReturnType<NonNullable<UiServices['avatar']>['mount']> | undefined>(
    undefined,
  );
  useEffect(() => {
    if (node.current === null || services.avatar === undefined) {
      return;
    }
    const mounted = services.avatar.mount(node.current, input.current);
    handle.current = mounted;
    return () => {
      handle.current = undefined;
      mounted.dispose();
    };
  }, [services.avatar]);
  useEffect(() => {
    handle.current?.update(props);
  }, [props]);
  return (
    <span ref={node}>
      {services.avatar === undefined ? <ListChecks size={props.size ?? 15} /> : null}
    </span>
  );
}
