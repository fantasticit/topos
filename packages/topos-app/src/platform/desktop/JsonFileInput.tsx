import { useEffect, useRef, useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';
import { chooseJsonFile, fileDialogInvoke } from './file-dialogs.js';

/** 取消不会触发 onFile，系统读取失败保留当前草稿。 */
export function JsonFileInput(props: {
  label: string;
  disabled?: boolean;
  className?: string | undefined;
  scopeKey?: unknown;
  onFile(file: File): void;
  onError(error: unknown): void;
}) {
  const [pending, setPending] = useState(false);
  const [name, setName] = useState('');
  const generation = useRef(0);
  useEffect(() => {
    setName('');
    return () => {
      generation.current += 1;
    };
  }, [props.scopeKey]);
  if (!fileDialogInvoke(window)) {
    return (
      <input
        type="file"
        accept=".json,application/json"
        aria-label={props.label}
        className={props.className}
        disabled={props.disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            props.onFile(file);
          }
          event.target.value = '';
        }}
      />
    );
  }
  return (
    <>
      <ActionButton
        disabled={props.disabled || pending}
        loading={pending}
        onClick={() => {
          const current = generation.current;
          setPending(true);
          void chooseJsonFile(window)
            .then((file) => {
              if (file && current === generation.current) {
                setName(file.name);
                props.onFile(file);
              }
            })
            .catch((reason: unknown) => {
              if (current === generation.current) {
                props.onError(reason);
              }
            })
            .finally(() => setPending(false));
        }}
      >
        {props.label}
      </ActionButton>
      {name ? <span role="status">{name}</span> : null}
    </>
  );
}
