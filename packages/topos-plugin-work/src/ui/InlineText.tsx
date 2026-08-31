import { useEffect, useRef } from 'react';
import type { UiMarkdown } from '@topos/ui-extension';

export function InlineText(props: { text: string; service?: UiMarkdown | undefined }) {
  const node = useRef<HTMLSpanElement>(null);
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
    handle.current?.update({ text: props.text });
  }, [props.text]);
  return <span ref={node}>{props.service === undefined ? props.text : null}</span>;
}
