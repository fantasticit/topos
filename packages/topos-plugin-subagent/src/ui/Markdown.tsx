import { useEffect, useRef } from 'react';
import type { UiMarkdown } from '@topos/ui-extension';

export function Markdown(props: {
  text: string;
  live?: boolean | undefined;
  service?: UiMarkdown | undefined;
}) {
  const node = useRef<HTMLDivElement>(null);
  const handle = useRef<ReturnType<UiMarkdown['mount']> | undefined>(undefined);
  const text = useRef(props.text);
  text.current = props.text;
  useEffect(() => {
    if (node.current === null || props.service === undefined) {
      return;
    }
    const mounted = props.service.mount(node.current, { text: text.current });
    handle.current = mounted;
    return () => {
      handle.current = undefined;
      mounted.dispose();
    };
  }, [props.service]);
  useEffect(() => {
    handle.current?.update({ text: props.text, live: props.live });
  }, [props.text, props.live]);
  return <div ref={node}>{props.service === undefined ? props.text : null}</div>;
}
