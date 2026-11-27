import { useEffect, useRef, useState } from 'react';
import { ActionButton, SettingsGroup, TextField } from '@topos/ui/v6.js';

export function UserCenter(props: {
  displayName?: string | undefined;
  onSaveName: (displayName: string) => void | Promise<void>;
  onDirty?: ((dirty: boolean) => void) | undefined;
}) {
  const saved = props.displayName ?? '';
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const dirty = draft.trim() !== saved.trim();
  const { onDirty } = props;
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  const save = async () => {
    if (!dirty || pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await props.onSaveName(draft);
    } catch {
      setError('称呼未能保存。输入已保留，请重试。');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <SettingsGroup
      title="称呼"
      id="identity"
      description="仅保存在本机，并随任务提示词发送给模型；留空则不使用称呼。"
    >
      <TextField
        label="如何称呼您"
        value={draft}
        disabled={busy}
        data-user-name-input=""
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            void save();
          }
        }}
      />
      {error ? <p role="alert">{error}</p> : null}
      <ActionButton
        emphasis="primary"
        data-save-user-name=""
        loading={busy}
        disabled={!dirty}
        onClick={() => void save()}
      >
        保存称呼
      </ActionButton>
    </SettingsGroup>
  );
}
