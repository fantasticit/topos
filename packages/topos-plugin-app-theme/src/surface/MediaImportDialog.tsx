import { useEffect, useRef, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { ActionButton, EditorDialog, FilePicker } from '@topos/ui/v6.js';
import { transferMedia } from './media-transfer-client.js';
import { fileBase64, videoPoster } from './media-file.js';

export function MediaImportDialog(props: {
  open: boolean;
  client: PluginSurfaceClient;
  onClose: () => void;
  onImported: () => Promise<void>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(0);
  const [preview, setPreview] = useState('');
  const current = useRef<{ controller: AbortController; jobId: string; video: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (!file) {
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(
    () => () => {
      const job = current.current;
      job?.controller.abort();
      if (job && !job.video) {
        void props.client
          .callControl('theme.media.cancel', { jobId: job.jobId })
          .catch(() => undefined);
      }
    },
    [props.client],
  );
  const cancel = () => {
    const job = current.current;
    job?.controller.abort();
    if (job && !job.video) {
      void props.client
        .callControl('theme.media.cancel', { jobId: job.jobId })
        .catch(() => undefined);
    }
  };
  const submit = async () => {
    if (!file) {
      return;
    }
    const controller = new AbortController();
    const video = file.type === 'video/mp4';
    const state = { controller, jobId: crypto.randomUUID(), video };
    current.current = state;
    setBusy(true);
    setError('');
    setLoaded(0);
    let poll: number | undefined;
    try {
      const limit = video ? 100 * 1024 * 1024 : 6 * 1024 * 1024;
      if (file.size === 0 || file.size > limit) {
        throw new Error(
          video
            ? '视频不能超过 100 MiB。请选择较小的文件。'
            : '图片不能超过 6 MiB。请选择较小的文件。',
        );
      }
      if (video) {
        const posterBase64 = await fileBase64(
          await videoPoster(file, controller.signal),
          controller.signal,
        );
        controller.signal.throwIfAborted();
        const poster = (await props.client.callControl('theme.media.import-bytes', {
          jobId: state.jobId,
          displayName: `${file.name}封面.png`,
          base64: posterBase64,
        })) as { id: string };
        controller.signal.throwIfAborted();
        await transferMedia({
          client: props.client,
          file,
          signal: controller.signal,
          posterId: poster.id,
          progress: setLoaded,
        });
      } else {
        const base64 = await fileBase64(file, controller.signal);
        controller.signal.throwIfAborted();
        poll = window.setInterval(() => {
          void props.client
            .callControl('theme.media.status', { jobId: state.jobId })
            .then((value) => setLoaded((value as { loadedBytes: number }).loadedBytes))
            .catch(() => undefined);
        }, 300);
        await props.client.callControl('theme.media.import-bytes', {
          jobId: state.jobId,
          displayName: file.name,
          base64,
        });
      }
      await props.onImported();
      setFile(null);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(
          '媒体读取、校验或导入未完成。请确认文件可在本机打开，图片不超过 6 MiB、视频不超过 100 MiB，并检查后台连接后重试。',
        );
        throw cause;
      }
    } finally {
      clearInterval(poll);
      current.current = null;
      setBusy(false);
    }
  };
  return (
    <EditorDialog
      open={props.open}
      title="导入媒体"
      onClose={props.onClose}
      onSubmit={submit}
      submitLabel="导入"
      disabled={!file}
    >
      <p>图片最大 6 MiB，MP4 视频最大 100 MiB。导入不会自动替换当前背景。</p>
      <FilePicker
        label="选择本机媒体"
        draggable
        file={file}
        maxBytes={(selected) => (selected.type === 'video/mp4' ? 100 : 6) * 1024 * 1024}
        hint="PNG、JPEG、GIF、BMP、WebP 图片最大 6 MiB；MP4 视频最大 100 MiB"
        accept="image/png,image/jpeg,image/gif,image/bmp,image/webp,video/mp4"
        disabled={busy}
        onChange={(selected) => {
          setFile(selected);
          setError('');
        }}
      />
      {file && preview ? (
        <div className="media-preview">
          {file.type === 'video/mp4' ? (
            <video src={preview} muted controls preload="metadata" />
          ) : (
            <img src={preview} alt="所选媒体预览" />
          )}
        </div>
      ) : null}
      {busy ? (
        <div role="status">
          <p>正在校验并导入 {file?.name}</p>
          <progress max={file?.size || 1} value={loaded} />
          <ActionButton onClick={cancel}>取消导入</ActionButton>
        </div>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </EditorDialog>
  );
}
