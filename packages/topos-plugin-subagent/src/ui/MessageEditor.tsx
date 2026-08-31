import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import type { UiMessageEditorHandle, UiMessageEditorInput } from '@topos/ui-extension';
import { usePluginServices } from './PluginServices.js';

export type MessageEditorHandle = Pick<UiMessageEditorHandle, 'focus' | 'setText'>;
export function MessageEditor(
  props: Omit<UiMessageEditorInput, 'label'> & {
    ariaLabel: string;
    sendShortcut: 'enter';
    ref?: Ref<MessageEditorHandle>;
  },
) {
  const service = usePluginServices().messageEditor;
  const node = useRef<HTMLDivElement>(null);
  const mounted = useRef<UiMessageEditorHandle | undefined>(undefined);
  const latest = useRef<UiMessageEditorInput>({ ...props, label: props.ariaLabel });
  latest.current = { ...props, label: props.ariaLabel };
  useImperativeHandle(
    props.ref,
    () => ({
      focus: () => mounted.current?.focus(),
      setText: (text) => mounted.current?.setText(text),
    }),
    [],
  );
  useEffect(() => {
    if (node.current === null || service === undefined) {
      return;
    }
    const handle = service.mount(node.current, latest.current);
    mounted.current = handle;
    return () => {
      mounted.current = undefined;
      handle.dispose();
    };
  }, [service]);
  useEffect(() => {
    mounted.current?.update(latest.current);
  });
  return (
    <div ref={node}>
      {service === undefined ? (
        <textarea
          aria-label={props.ariaLabel}
          value={props.text}
          disabled={props.editable === false}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        />
      ) : null}
    </div>
  );
}
