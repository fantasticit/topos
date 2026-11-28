import { useState } from 'react';
import { ActionButton, EditorDialog, TextAreaField, FilePicker } from '@topos/ui/v6.js';
import type { SurfaceThemePack } from './model.js';

export function ThemeImportDialog(props: {
  install: (pack: SurfaceThemePack) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const install = async () => {
    setError('');
    try {
      const pack = JSON.parse(draft) as SurfaceThemePack;
      await props.install(pack);
    } catch (cause) {
      setError('主题校验或安装未完成。请核对字段与配色对比度后重试，输入内容已保留。');
      throw cause;
    }
  };
  return (
    <>
      <ActionButton
        onClick={() => {
          setOpen(true);
          setError('');
        }}
      >
        导入主题
      </ActionButton>
      <EditorDialog
        open={open}
        title="导入主题"
        onClose={() => setOpen(false)}
        onSubmit={install}
        submitLabel="校验并安装"
        disabled={draft.trim() === ''}
      >
        <p>选择主题 JSON 或粘贴内容。主题先由本机校验，校验失败不会替换当前主题。</p>
        <FilePicker
          label="主题文件"
          file={file}
          maxBytes={16 * 1024 * 1024}
          hint="JSON，最大 16 MiB"
          accept="application/json,.json"
          onChange={(file) => {
            setFile(file);
            if (!file) {
              setDraft('');
            }
            if (file && file.size <= 16 * 1024 * 1024) {
              void file
                .text()
                .then(setDraft)
                .catch(() => setError('文件无法读取，请重新选择。'));
            } else if (file) {
              setError('主题文件过大，请选择不超过 16 MiB 的文件。');
            }
          }}
        />
        <TextAreaField
          label="主题 JSON"
          value={draft}
          rows={14}
          onChange={(event) => setDraft(event.target.value)}
        />
        {error ? <p role="alert">{error}</p> : null}
      </EditorDialog>
    </>
  );
}
