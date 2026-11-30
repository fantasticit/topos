import styles from './surface.module.css';
import { useCallback, useEffect, useState, useRef } from 'react';
import { Button, Input, Spin } from 'antd';
import { SettingsGroup, SettingsHint, SettingsStack } from '@topos/ui/v6.js';
import type { CompanionPort } from './port.js';

interface RecordItem {
  id: string;
  text: string;
  revision: number;
}
export function MemoryView({ port, companionId }: { port: CompanionPort; companionId: string }) {
  const [records, setRecords] = useState<RecordItem[]>([]);
  const [background, setBackground] = useState('');
  const [draft, setDraft] = useState('');
  const savedBackground = useRef('');
  const [dirtyRecords, setDirtyRecords] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState('loading');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    const [items, user] = await Promise.all([
      port.read<RecordItem[]>('companions.memory.list', { companionId }),
      port.read<{ text: string }>('companions.memory.background.get', { companionId }),
    ]);
    setRecords(items);
    setBackground((current) => (current === savedBackground.current ? user.text : current));
    savedBackground.current = user.text;
    setStatus('ready');
  }, [port, companionId]);
  useEffect(() => {
    void refresh().catch(() => setStatus('unavailable'));
  }, [refresh]);
  useEffect(() => {
    void port
      .reportState({
        dirty:
          background !== savedBackground.current ||
          Object.values(dirtyRecords).some(Boolean) ||
          Boolean(draft.trim()),
        composing: false,
        pendingWrites: busy ? 1 : 0,
      })
      .catch(() => undefined);
  }, [port, background, dirtyRecords, draft, busy]);
  const mutate = async (method: string, params: Record<string, unknown>) => {
    setBusy(true);
    try {
      await port.write(method, { ...params, companionId });
      await refresh();
      if (typeof params.id === 'string') {
        setDirtyRecords((previous) => ({ ...previous, [String(params.id)]: false }));
      }
      setStatus('saved');
      return true;
    } catch {
      setStatus('failed');
    } finally {
      setBusy(false);
    }
  };
  if (status === 'loading') {
    return <Spin />;
  }
  if (status === 'unavailable') {
    return <p role="status">记忆能力未连接，当前对话仍可继续，不会读取全局任务记忆。</p>;
  }
  return (
    <SettingsStack className={styles.memory}>
      {status === 'saved' ? <p role="status">已保存</p> : null}
      {status === 'failed' ? (
        <p role="alert">
          更改未完成，请重新读取后重试。
          <Button onClick={() => void refresh().catch(() => setStatus('unavailable'))}>
            重新读取
          </Button>
        </p>
      ) : null}
      <SettingsGroup
        framed={false}
        title="关于您"
        description="明确填写的背景可供本机伙伴使用，不读取普通任务的记忆。"
      >
        <Input.TextArea
          disabled={busy}
          aria-label="用户背景"
          value={background}
          maxLength={16384}
          onChange={(event) => setBackground(event.target.value)}
          onBlur={() => {
            if (background !== savedBackground.current) {
              void mutate('companions.memory.background.update', { text: background });
            }
          }}
          autoSize={{ minRows: 3, maxRows: 8 }}
        />
      </SettingsGroup>
      <SettingsGroup framed={false} title="独立记忆" description="仅当前伙伴可以使用这些记录。">
        {records.length === 0 ? (
          <SettingsHint>尚无记忆记录。</SettingsHint>
        ) : (
          records.map((one) => (
            <MemoryRecordEditor
              key={`${one.id}:${one.revision}`}
              record={one}
              busy={busy}
              onDirty={(value) => setDirtyRecords((previous) => ({ ...previous, [one.id]: value }))}
              save={(text) =>
                mutate('companions.memory.update', {
                  id: one.id,
                  expectedRevision: one.revision,
                  text,
                })
              }
              remove={() =>
                mutate('companions.memory.remove', { id: one.id, expectedRevision: one.revision })
              }
            />
          ))
        )}
        <Input.TextArea
          disabled={busy}
          aria-label="新增记忆"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          autoSize={{ minRows: 2, maxRows: 6 }}
        />
        <Button
          disabled={!draft.trim()}
          loading={busy}
          onClick={() =>
            void mutate('companions.memory.create', { text: draft }).then((saved) => {
              if (saved) {
                setDraft('');
              }
            })
          }
        >
          添加记忆
        </Button>
      </SettingsGroup>
    </SettingsStack>
  );
}

function MemoryRecordEditor({
  record,
  busy,
  onDirty,
  save,
  remove,
}: {
  record: RecordItem;
  busy: boolean;
  onDirty: (value: boolean) => void;
  save: (text: string) => Promise<boolean | undefined>;
  remove: () => Promise<boolean | undefined>;
}) {
  const [text, setText] = useState(record.text);
  return (
    <div>
      <Input.TextArea
        aria-label="记忆内容"
        disabled={busy}
        value={text}
        autoSize={{ minRows: 2, maxRows: 6 }}
        onChange={(event) => {
          setText(event.target.value);
          onDirty(event.target.value !== record.text);
        }}
        onBlur={() => {
          if (text.trim() && text !== record.text) {
            void save(text);
          }
        }}
      />

      <Button disabled={busy} onClick={() => void remove()}>
        删除
      </Button>
    </div>
  );
}
