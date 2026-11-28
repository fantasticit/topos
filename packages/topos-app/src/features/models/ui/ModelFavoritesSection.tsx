import { useEffect, useState } from 'react';
import { InputNumber } from 'antd';
import {
  ActionButton,
  EditorDialog,
  SelectField,
  SettingsGroup,
  SettingsRow,
} from '@topos/ui/v6.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';

interface Favorite {
  profileId: string;
  sourceKey: string;
  modelId: string;
  parameters: Record<string, number>;
  availability: 'configured' | 'missing';
}
interface Favorites {
  revision: number;
  items: Favorite[];
}
export function ModelFavoritesSection({ readOnly = false }: { readonly readOnly?: boolean }) {
  const { run, models } = useModelSettingsPort();
  const [data, setData] = useState<Favorites>();
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState('');
  const [editing, setEditing] = useState<Favorite>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError(false);
    if (run) {
      void run('model.favorites.list', {})
        .then((value) => {
          const favorites = value as Favorites;
          if (!Number.isSafeInteger(favorites?.revision) || !Array.isArray(favorites?.items)) {
            throw new Error('INVALID_FAVORITES');
          }
          if (active) {
            setData(favorites);
          }
        })
        .catch(() => {
          if (active) {
            setError(true);
          }
        });
    }
    return () => {
      active = false;
    };
  }, [run, revision]);
  const save = async (profileId: string, parameters: Record<string, number>, remove = false) => {
    if (!run || !data || busy || readOnly) {
      return;
    }
    setBusy(true);
    setError(false);
    try {
      setData(
        (await run('model.favorites.save', {
          revision: data.revision,
          profileId,
          parameters,
          remove,
        })) as Favorites,
      );
    } catch (cause) {
      setError(true);
      throw cause;
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsGroup
      id="favorites"
      title="收藏模型"
      description="收藏绑定当前模型与来源。参数保存在本机，暂不自动应用到对话。"
    >
      {readOnly ? <p role="status">当前没有可用模型，已有收藏保留，仅可查看。</p> : null}
      {!run ? <p role="status">尚未连接后台服务。</p> : null}
      {run && !data && !error ? <p role="status">正在读取收藏…</p> : null}
      {error ? (
        <div role="alert">
          <p>收藏未能读取或保存。配置可能已更改，请重新读取后重试。</p>
          <ActionButton disabled={busy} onClick={() => setRevision((one) => one + 1)}>
            重新读取
          </ActionButton>
        </div>
      ) : null}
      {data ? (
        <>
          <SettingsRow title="添加收藏">
            <SelectField
              label="选择模型"
              disabled={readOnly || busy}
              value={selected}
              onChange={(event) => setSelected(event.target.value)}
            >
              <option value="">请选择模型</option>
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.displayName} · {model.channelDisplayName}
                </option>
              ))}
            </SelectField>
            <ActionButton
              disabled={readOnly || busy || !selected}
              onClick={() =>
                void save(
                  selected,
                  data.items.find((one) => one.profileId === selected)?.parameters ?? {},
                ).catch(() => undefined)
              }
            >
              收藏
            </ActionButton>
          </SettingsRow>
          {data.items.length === 0 ? <p>尚未收藏模型。</p> : null}
          {data.items.map((one) => {
            const configured = one.availability === 'configured';
            const model = configured
              ? models.find(
                  (item) =>
                    item.id === one.profileId &&
                    item.channelId === one.sourceKey &&
                    item.remoteModelId === one.modelId,
                )
              : undefined;
            return (
              <SettingsRow
                key={one.profileId}
                title={model?.displayName ?? one.modelId}
                description={
                  model
                    ? model.channelDisplayName
                    : '原来源或模型已不可用。收藏保留，未自动绑定其他来源。'
                }
              >
                <ActionButton
                  disabled={readOnly || busy || !configured}
                  onClick={() => setEditing(one)}
                >
                  参数
                </ActionButton>
                <ActionButton
                  disabled={readOnly || busy}
                  onClick={() => void save(one.profileId, {}, true).catch(() => undefined)}
                >
                  移除
                </ActionButton>
              </SettingsRow>
            );
          })}
        </>
      ) : null}
      {editing && !readOnly ? (
        <EditorDialog
          open
          title="收藏参数"
          submitLabel="保存"
          onClose={() => setEditing(undefined)}
          onSubmit={async () => {
            await save(editing.profileId, editing.parameters);
            setEditing(undefined);
          }}
        >
          <p>留空时使用模型自身配置。参数仅保存为收藏预设。</p>
          {(
            [
              ['temperature', '温度', 2],
              ['topP', '采样范围', 1],
              ['maxOutputTokens', '最大输出 Token', 1_000_000],
            ] as const
          ).map(([key, label, max]) => (
            <SettingsRow key={key} title={label}>
              <InputNumber
                aria-label={label}
                min={key === 'maxOutputTokens' ? 1 : 0}
                max={max}
                precision={key === 'maxOutputTokens' ? 0 : 2}
                value={editing.parameters[key] ?? null}
                onChange={(value) => {
                  const parameters = { ...editing.parameters };
                  if (value === null) {
                    delete parameters[key];
                  } else {
                    parameters[key] = value;
                  }
                  setEditing({ ...editing, parameters });
                }}
              />
            </SettingsRow>
          ))}
        </EditorDialog>
      ) : null}
    </SettingsGroup>
  );
}
