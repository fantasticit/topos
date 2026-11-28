import { useId, useState, useRef, useEffect } from 'react';
import { Button, Upload } from 'antd';
import type { ReactNode, ComponentProps, DragEvent } from 'react';
import styles from './file-picker.module.css';

export interface FilePickerProps {
  readonly label: string;
  readonly scopeKey?: unknown;
  readonly accept?: string | undefined;
  readonly maxBytes?: number | ((file: File) => number) | undefined;
  readonly hint?: ReactNode;
  readonly disabled?: boolean | undefined;
  readonly draggable?: boolean;
  readonly file?: File | null | undefined;
  readonly onChange: (file: File | null) => void;
  readonly read?: (() => Promise<File | undefined>) | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
}

/** 受控本机文件选择：选择与拖入使用同一校验；取消和错误保留已有文件。 */
export function FilePicker(props: FilePickerProps) {
  const id = useId();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    setPending(false);
    setError('');
    return () => {
      generation.current += 1;
    };
  }, [props.scopeKey]);
  const take = (file: File) => {
    const limit = typeof props.maxBytes === 'function' ? props.maxBytes(file) : props.maxBytes;
    if (!matchesFile(file, props.accept) || file.size === 0 || (limit && file.size > limit)) {
      setError('文件格式或大小不符合要求，请根据下方说明重新选择。');
      return;
    }
    setError('');
    props.onChange(file);
  };
  const disabled = props.disabled || pending;
  const control = (
    <Button
      disabled={disabled}
      loading={pending}
      aria-label={props.label}
      aria-describedby={`${id}-hint`}
    >
      选择文件
    </Button>
  );
  const uploadProps = {
    accept: props.accept ?? '',
    disabled,
    multiple: false,
    showUploadList: false,
    onDrop: (event: DragEvent) => {
      const file = event.dataTransfer.files[0];
      if (file && !matchesFile(file, props.accept)) {
        take(file);
      }
    },
    beforeUpload: (file: File) => {
      take(file);
      return false as const;
    },
  };
  return (
    <div className={styles.field} role="group" aria-label={props.label}>
      <span>{props.label}</span>
      {props.read ? (
        <Button
          aria-label={props.label}
          aria-describedby={`${id}-hint`}
          disabled={disabled}
          loading={pending}
          onClick={() => {
            const current = generation.current;
            setPending(true);
            void props.read!()
              .then((file) => {
                if (file && current === generation.current) {
                  take(file);
                }
              })
              .catch((cause: unknown) => {
                if (current !== generation.current) {
                  return;
                }
                setError('文件无法读取，请检查访问权限后重新选择。');
                props.onError?.(cause);
              })
              .finally(() => {
                if (current === generation.current) {
                  setPending(false);
                }
              });
          }}
        >
          选择文件
        </Button>
      ) : null}
      {!props.read && props.draggable ? (
        <Upload.Dragger {...uploadProps}>
          {control}
          <p>或将文件拖到此处</p>
        </Upload.Dragger>
      ) : null}
      {!props.read && !props.draggable ? <Upload {...uploadProps}>{control}</Upload> : null}
      <small id={`${id}-hint`}>{props.hint ?? `支持格式：${props.accept ?? '所有文件'}`}</small>
      {props.file ? (
        <div className={styles.selection}>
          <span>
            {props.file.name} ·{' '}
            {(props.file.size / 1024).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} KiB
          </span>
          <Button
            size="small"
            disabled={disabled}
            onClick={() => {
              setError('');
              props.onChange(null);
            }}
          >
            移除
          </Button>
        </div>
      ) : null}
      {error ? <small role="alert">{error}</small> : null}
    </div>
  );
}

function matchesFile(file: File, accept = ''): boolean {
  return (
    accept === '' ||
    accept.split(',').some((entry) => {
      const format = entry.trim().toLowerCase();
      if (format.startsWith('.')) {
        return file.name.toLowerCase().endsWith(format);
      }
      return format.endsWith('/*')
        ? file.type.startsWith(format.slice(0, -1))
        : file.type === format;
    })
  );
}

/** 已有原生路径选择器的网页回退；按钮与状态反馈由调用入口保留。 */
export function HiddenFileInput(props: Omit<ComponentProps<'input'>, 'type' | 'hidden'>) {
  return <input {...props} type="file" hidden />;
}
