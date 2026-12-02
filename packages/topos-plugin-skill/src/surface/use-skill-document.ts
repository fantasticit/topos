import { useEffect, useMemo, useRef, useState } from 'react';
import type { SkillResourceRef } from '../library-types.js';
import { draftQueue } from './reader-session.js';
import { useDraftWriter } from './use-draft-writer.js';
import type { DocumentReply, FileListing, LibraryCall, ReaderState } from './library-client.js';

/** 载入状态按文件隔离；过期回包不会写入新文件。 */
function useResourceDocument(call: LibraryCall, resource: SkillResourceRef) {
  const [files, setFiles] = useState<FileListing>();
  const [path, setPath] = useState<string>();
  const [document, setDocument] = useState<DocumentReply>();
  const [recovery, setRecovery] = useState<ReaderState>();
  const [error, setError] = useState<string>();
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    void call<FileListing>('skill.document.list', { resource })
      .then((next) => {
        if (active) {
          setFiles(next);
        }
      })
      .catch(() => {
        if (active) {
          setError('文件列表读取失败，请返回列表后重试。');
        }
      });
    return () => {
      active = false;
    };
  }, [call, resource]);
  useEffect(() => {
    const current = ++generation.current;
    setDocument(undefined);
    setRecovery(undefined);
    setError(undefined);
    void Promise.all([
      call<DocumentReply>('skill.document.read', { resource, path }),
      call<ReaderState>('skill.reader.get', { resource, path }),
    ])
      .then(([next, state]) => {
        if (current !== generation.current) {
          return;
        }
        setDocument(next);
        setRecovery(state);
      })
      .catch(() => {
        if (current === generation.current) {
          setError('正文读取失败，请重试。');
        }
      });
    return () => {
      generation.current += 1;
    };
  }, [call, resource, path, reload]);
  return { files, path, setPath, document, recovery, setRecovery, error, setError, setReload };
}

/** 一个挂载实例只拥有一种资源；父层用资源身份作为 key。 */
export function useSkillDocument(call: LibraryCall, resource: SkillResourceRef) {
  const loaded = useResourceDocument(call, resource);
  const { files, document, recovery, setRecovery, setError, setReload, setPath } = loaded;
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setBody(document?.body ?? '');
    setEditing(false);
  }, [document]);
  const queue = useMemo(
    () =>
      draftQueue(async (text) => {
        await call('skill.reader.put', {
          resource,
          path: document?.path,
          draft: { body: text, baseRevision: document?.revision },
        });
      }),
    [call, resource, document?.path, document?.revision],
  );
  const writer = useDraftWriter(queue);
  const error =
    loaded.error ??
    (writer.status === 'failed' ? '草稿尚未保存到本机，请保留编辑内容并重试。' : undefined);
  useBeforeUnload(editing);
  const update = (text: string) => {
    setBody(text);
    void writer.put(text).catch(() => undefined);
  };
  const discard = async () => {
    await queue.flush().catch(() => undefined);
    await call('skill.reader.discard', { resource, path: document?.path });
    writer.reset();
    setEditing(false);
    setRecovery(undefined);
    setBody(document?.body ?? '');
  };
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await writer.flush().catch(() => writer.put(body));
      await call('skill.document.write', {
        resource,
        path: document?.path,
        body,
        baseRevision: document?.revision,
      });
      await call('skill.reader.discard', { resource, path: document?.path });
      setEditing(false);
      setReload((n) => n + 1);
    } catch {
      setError(
        '正文未保存。文件可能已变更或存储不可写；当前编辑内容已保留，请复制修改内容后重新读取。',
      );
      throw new Error('正文未保存');
    } finally {
      setBusy(false);
    }
  };
  const restore = () => {
    if (recovery?.draft?.recovery !== 'restorable') {
      return;
    }
    setBody(recovery.draft.body);
    setEditing(true);
    writer.restored();
    setRecovery(undefined);
  };
  return {
    files,
    document,
    recovery,
    body,
    editing,
    error,
    busy,
    draftStatus: writer.status,
    update,
    save,
    discard,
    restore,
    setEditing,
    setPath,
    setError,
    refresh: () => setReload((n) => n + 1),
  };
}

function useBeforeUnload(editing: boolean) {
  useEffect(() => {
    if (!editing) {
      return;
    }
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [editing]);
}
