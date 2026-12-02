import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import { FilePicker } from '@topos/ui/v6.js';

type JsonFileReader = (() => Promise<File | undefined>) | undefined;
const Reader = createContext<JsonFileReader>(undefined);
export function JsonFileReaderProvider(props: { read: JsonFileReader; children: ReactNode }) {
  return <Reader.Provider value={props.read}>{props.children}</Reader.Provider>;
}

/** 取消不会触发 onFile，系统读取失败保留当前草稿。 */
export function JsonFileInput(props: {
  label: string;
  disabled?: boolean;
  className?: string | undefined;
  scopeKey?: unknown;
  onFile(file: File): void;
  onError(error: unknown): void;
}) {
  const read = useContext(Reader);
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => setFile(null), [props.scopeKey]);
  return (
    <div className={props.className}>
      <FilePicker
        label={props.label}
        scopeKey={props.scopeKey}
        accept=".json,application/json"
        maxBytes={16 * 1024 * 1024}
        hint="JSON，最大 16 MiB"
        disabled={props.disabled}
        file={file}
        read={read}
        onError={props.onError}
        onChange={(selected) => {
          setFile(selected);
          if (selected) {
            props.onFile(selected);
          }
        }}
      />
    </div>
  );
}
