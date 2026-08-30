import { Input } from 'antd';
import { createContext, useContext, useEffect, useRef } from 'react';
import type { UiTextEditor, UiTextEditorInput } from '@topos/ui-extension';

export const TextEditorContext = createContext<UiTextEditor | undefined>(undefined);

export function MentionTextArea(props: UiTextEditorInput) {
  const editor = useContext(TextEditorContext);
  const element = useRef<HTMLDivElement>(null);
  const handle = useRef<ReturnType<UiTextEditor['mount']> | undefined>(undefined);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    if (editor === undefined || element.current === null) {
      return;
    }
    const mounted = editor.mount(element.current, latest.current);
    handle.current = mounted;
    return () => {
      handle.current = undefined;
      mounted.dispose();
    };
  }, [editor]);
  useEffect(() => {
    handle.current?.update(props);
  }, [props]);
  if (editor !== undefined) {
    return <div ref={element} />;
  }
  return (
    <Input.TextArea
      aria-label={props.label}
      value={props.text}
      {...(props.hook === undefined ? {} : { [props.hook]: 'true' })}
      onChange={(event) => props.onChange(event.currentTarget.value)}
    />
  );
}
