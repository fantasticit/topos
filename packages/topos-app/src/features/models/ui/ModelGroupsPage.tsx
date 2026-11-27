import { useEffect, useState } from 'react';
import {
  ActionButton,
  CollectionShell,
  DangerConfirmation,
  SettingsGroup,
  SettingsRow,
} from '@topos/ui/v6.js';
import type { SettingsPageContext } from '@/shared/lib/settings-page.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { useModelSettings } from '../application/use-model-settings.js';
import { errorMessage, objectOf, type ModelGroup } from '../model/model-management.js';
import { ModelGroupEditor } from './ModelGroupEditor.js';
import styles from './model-management.module.css';

const strategies = { order: '按顺序', rotate: '轮流选择', weighted: '加权轮流' };
export function ModelGroupsPage(props: SettingsPageContext) {
  const port = useModelSettingsPort();
  const { run } = port;
  const state = useModelSettings(port.run, props.visible);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<ModelGroup | null>();
  const [removing, setRemoving] = useState<ModelGroup>();
  const [preview, setPreview] = useState('');
  const [history, setHistory] = useState<readonly Record<string, unknown>[]>([]);
  const [failure, setFailure] = useState('');
  useEffect(() => {
    let live = true;
    if (props.visible && run !== undefined) {
      void run('model.group.history', {}).then(
        (raw) => {
          const value = objectOf(raw);
          if (live && Array.isArray(value.decisions)) {
            setHistory(value.decisions.map(objectOf));
          }
        },
        () => {
          if (live) {
            setFailure('最近选择暂时无法读取，请刷新后重试。');
          }
        },
      );
    }
    return () => {
      live = false;
    };
  }, [run, props.visible, state.settings]);
  const groups = state.settings?.groups ?? [];
  const shown = groups.filter((group) =>
    group.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const perform = async (method: string, params: Record<string, unknown>) => {
    if (port.run === undefined) {
      throw new Error('后台服务未连接。');
    }
    return port.run(method, params);
  };
  return (
    <div className={styles.page}>
      <div className={styles.groupCollection}>
        <CollectionShell
          title="已配置的模型组"
          description="组合已配置的模型，按任务需要选择采用方式。"
          query={query}
          onQuery={setQuery}
          layout="rows"
          status={collectionStatus(state.loading, state.error, groups.length, shown.length)}
          error={{ message: state.error, retry: () => void state.reload() }}
          actions={
            <ActionButton
              emphasis="primary"
              disabled={state.settings === undefined}
              onClick={() => setEditing(null)}
            >
              新建模型组
            </ActionButton>
          }
          empty={{
            title: '尚无模型组',
            description: '添加可用候选模型后，才能从任务模型选择器采用。',
          }}
          detail={
            editing === undefined || editing === null
              ? undefined
              : {
                  content: (
                    <ModelGroupEditor
                      key={editing.id}
                      inline
                      group={editing}
                      models={port.models}
                      setDirty={props.setDirty}
                      onClose={() => setEditing(undefined)}
                      onSave={async (group) => {
                        await perform('model.group.upsert', {
                          expectedRevision: state.settings?.revision,
                          group,
                        });
                        await state.reload();
                      }}
                    />
                  ),
                  onBack: () => setEditing(undefined),
                }
          }
        >
          {shown.map((group) => (
            <div key={group.id} className={styles.row}>
              <div>
                <h3>{group.name}</h3>
                <p className={styles.muted}>
                  {strategies[group.strategy]} · {group.members.length} 个候选 ·{' '}
                  {group.reselection === 'session' ? '任务期间固定' : '每次新输入重选'}
                </p>
              </div>
              <div className={styles.toolbar}>
                <ActionButton onClick={() => setEditing(group)}>编辑</ActionButton>
                <ActionButton
                  onClick={() => {
                    void perform('model.group.preview', { groupId: group.id }).then(
                      (raw) => {
                        const pick = objectOf(raw);
                        setPreview(
                          port.models.find((one) => one.id === pick.profileId)?.displayName ??
                            '当前没有可用候选，请检查来源或编辑模型组。',
                        );
                      },
                      (cause) => setFailure(errorMessage(cause)),
                    );
                  }}
                >
                  预览
                </ActionButton>
                <ActionButton danger onClick={() => setRemoving(group)}>
                  删除
                </ActionButton>
              </div>
            </div>
          ))}
        </CollectionShell>
      </div>
      {preview === '' ? null : (
        <div role="status" className={styles.preview}>
          预览：{preview}。预览不会推进轮转。
        </div>
      )}
      {failure === '' ? null : (
        <div role="alert" className={styles.error}>
          {failure}
        </div>
      )}
      <SettingsGroup title="最近选择" description="仅显示实际采用记录，不将预览记作任务选择。">
        {history.length === 0 ? (
          <SettingsRow
            title="暂无采用记录"
            description="从任务输入区选用模型组后，实际选择会显示在这里。"
          >
            {null}
          </SettingsRow>
        ) : (
          history.slice(0, 10).map((one) => (
            <SettingsRow
              key={String(one.decisionId)}
              title={groups.find((group) => group.id === one.groupId)?.name ?? '已移除的模型组'}
              description={new Date(Number(one.at)).toLocaleString()}
            >
              <span>
                {port.models.find((model) => model.id === one.profileId)?.displayName ??
                  '已移除的模型'}{' '}
                · {String(objectOf(one.source).sourceTitle)}
              </span>
            </SettingsRow>
          ))
        )}
      </SettingsGroup>
      {editing !== null ? null : (
        <ModelGroupEditor
          key="new"
          group={editing}
          models={port.models}
          setDirty={props.setDirty}
          onClose={() => setEditing(undefined)}
          onSave={async (group) => {
            await perform('model.group.upsert', {
              expectedRevision: state.settings?.revision,
              group,
            });
            await state.reload();
          }}
        />
      )}
      {removing === undefined ? null : (
        <DangerConfirmation
          open
          title={`删除“${removing.name}”？`}
          confirmLabel="删除模型组"
          onClose={() => setRemoving(undefined)}
          onConfirm={async () => {
            await perform('model.group.remove', {
              expectedRevision: state.settings?.revision,
              groupId: removing.id,
            });
            await state.reload();
          }}
        >
          仅删除模型组配置，保留模型、来源及历史选择。新输入不能继续引用此组。
        </DangerConfirmation>
      )}
    </div>
  );
}
function collectionStatus(loading: boolean, error: string, total: number, shown: number) {
  if (loading) {
    return 'loading';
  }
  if (error !== '') {
    return 'error';
  }
  if (total === 0) {
    return 'empty';
  }
  return shown === 0 ? 'no-results' : 'ready';
}
