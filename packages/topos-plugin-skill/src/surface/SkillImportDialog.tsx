import { FilePicker } from '@topos/ui/v6.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActionButton, ChoiceStrip, EditorDialog, SelectField, TextField } from '@topos/ui/v6.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import {
  copyRequest,
  createCopy,
  type FileListing,
  type ImportPreview,
  type LibraryCall,
} from './library-client.js';
import { createSkillSurfaceService, previewSkillArchive } from './skill-surface-service.js';

export function SkillImportDialog(props: {
  readonly client: PluginSurfaceClient;
  readonly call: LibraryCall;
  readonly workspaceId: string;
  readonly onClose: () => void;
  readonly onImported: () => void;
}) {
  const [kind, setKind] = useState('archive');
  const [source, setSource] = useState('');
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<ImportPreview>();
  const [files, setFiles] = useState<FileListing>();
  const [entry, setEntry] = useState('0');
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'user' | 'workspace'>('user');
  const [busy, setBusy] = useState(false);
  const [bytes, setBytes] = useState(0);
  const [error, setError] = useState<string>();
  const controller = useRef<AbortController | undefined>(undefined);
  const live = useRef(true);
  const previewRef = useRef<ImportPreview | undefined>(undefined);
  const service = useMemo(() => createSkillSurfaceService(props.client), [props.client]);
  const selected = preview?.items[Number(entry)];
  const request = useMemo(
    () => (selected === undefined ? undefined : copyRequest(selected, scope, props.workspaceId)),
    [selected, scope, props.workspaceId],
  );
  useEffect(
    () => () => {
      live.current = false;
      controller.current?.abort();
      if (previewRef.current !== undefined) {
        void props
          .call('skill.import.discard', { previewId: previewRef.current.previewId })
          .catch(() => undefined);
      }
    },
    [props.call],
  );
  useEffect(() => {
    let active = true;
    setFiles(undefined);
    if (selected !== undefined) {
      setName(selected.displayName);
      void props
        .call<FileListing>('skill.document.list', { resource: selected.resource })
        .then((next) => {
          if (active) {
            setFiles(next);
          }
        })
        .catch(() => {
          if (active) {
            setError('预览文件列表读取失败，请重新选择来源。');
          }
        });
    }
    return () => {
      active = false;
    };
  }, [props.call, selected]);
  const load = async () => {
    setBusy(true);
    setError(undefined);
    setBytes(0);
    const abort = new AbortController();
    controller.current = abort;
    try {
      let next: ImportPreview;
      if (kind === 'archive') {
        if (file === undefined) {
          throw new Error('请选择压缩包。');
        }
        next = await previewSkillArchive(props.client, file, {
          signal: abort.signal,
          onProgress: setBytes,
          onInstalling: () => undefined,
        });
      } else {
        next = await props.call<ImportPreview>('skill.import.preview', { source });
      }
      if (!live.current || abort.signal.aborted) {
        await props.call('skill.import.discard', { previewId: next.previewId });
        return;
      }
      previewRef.current = next;
      setPreview(next);
    } catch {
      if (live.current && !abort.signal.aborted) {
        setError('导入预览失败，请检查目录索引、正文和文件权限后重试。');
      }
    } finally {
      if (live.current) {
        setBusy(false);
      }
    }
  };
  return (
    <EditorDialog
      open
      title="导入技能"
      submitLabel="确认导入"
      disabled={busy || preview === undefined || (preview.kind === 'skill' && name.trim() === '')}
      onClose={props.onClose}
      onSubmit={async () => {
        try {
          if (preview?.kind === 'catalog') {
            await props.call('skill.catalog.import', { previewId: preview.previewId });
          } else if (request !== undefined) {
            await createCopy(props.call, {
              ...request,
              displayName: name.trim(),
              previewId: preview?.previewId,
            });
          } else {
            throw new Error('请先预览来源');
          }
          props.onImported();
        } catch (failure) {
          setError('导入未完成，原有技能保持不变。预览可能已过期，请关闭后重新选择来源。');
          throw failure;
        }
      }}
    >
      <div className="skill-form">
        <p>选择本机技能目录或压缩包。确认前仅预览，不覆盖已有内容。</p>
        {preview === undefined ? (
          <>
            <ChoiceStrip
              label="导入方式"
              value={kind}
              onChange={setKind}
              items={[
                { id: 'archive', label: '压缩包' },
                { id: 'directory', label: '本机文件夹' },
              ]}
            />
            {kind === 'archive' ? (
              <FilePicker
                label="技能压缩包"
                file={file}
                maxBytes={256 * 1024 * 1024}
                hint="ZIP、TGZ 或 TAR.GZ，最大 256 MiB"
                accept=".zip,.tar.gz,.tgz"
                disabled={busy}
                onChange={(selected) => setFile(selected ?? undefined)}
              />
            ) : (
              <>
                <TextField label="文件夹路径" value={source} readOnly />
                <ActionButton
                  disabled={busy}
                  onClick={() => {
                    void service
                      .pickDirectory()
                      .then((path) => {
                        if (path !== undefined) {
                          setSource(path);
                        }
                      })
                      .catch(() => setError('无法打开文件夹选择器，请重试。'));
                  }}
                >
                  选择文件夹
                </ActionButton>
              </>
            )}
            <ActionButton
              disabled={busy || (kind === 'archive' ? file === undefined : source === '')}
              onClick={() => {
                void load();
              }}
            >
              预览内容
            </ActionButton>
            {busy ? (
              <div role="status">
                正在读取与校验文件…
                {file === undefined ? null : <progress value={bytes} max={file.size} />}
                <ActionButton onClick={() => controller.current?.abort()}>取消读取</ActionButton>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <SelectField
              label="预览技能"
              value={entry}
              onChange={(event) => setEntry(event.target.value)}
            >
              {preview.items.map((item, index) => (
                <option key={item.resource.sourceId} value={index}>
                  {item.displayName}
                </option>
              ))}
            </SelectField>
            <p>
              {preview.kind === 'catalog'
                ? '确认后将此目录加入公开技能来源，不安装本地副本。'
                : '确认后仅为所选技能创建独立副本；不覆盖已有技能。'}
            </p>
            <p>{selected?.description}</p>
            {selected?.unrecognizedCategories?.length ? (
              <p role="status">此来源含未识别分类，原始元数据将保留。</p>
            ) : null}
            <ul className="skill-preview-files">
              {files?.files.map((one) => (
                <li key={one.path}>
                  {one.path} · {one.bytes} 字节
                </li>
              ))}
            </ul>
            {preview.kind === 'skill' ? (
              <>
                <TextField
                  label="副本名称"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <SelectField
                  label="保存范围"
                  value={scope}
                  onChange={(event) => setScope(event.target.value as 'user' | 'workspace')}
                >
                  <option value="user">当前用户</option>
                  <option value="workspace">当前工作区</option>
                </SelectField>
              </>
            ) : null}
          </>
        )}
        {error === undefined ? null : <p role="alert">{error}</p>}
      </div>
    </EditorDialog>
  );
}
