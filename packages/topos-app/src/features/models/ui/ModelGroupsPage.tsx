import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Input } from 'antd';
import { Plus } from '@topos/ui/icons.js';
import { ActionButton, DangerConfirmation, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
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
  const editTrigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (editing === undefined) {
      editTrigger.current?.focus({ preventScroll: true });
    }
  }, [editing]);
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
      {port.models.length === 0 ? (
        <div role="status">
          <p>尚未配置可用模型。</p>
          <ActionButton onClick={() => props.navigate('model')}>添加模型供应商</ActionButton>
        </div>
      ) : null}
      <section
        className={styles.groupSection}
        aria-label="已配置的模型组"
        hidden={editing !== undefined || (port.models.length === 0 && groups.length === 0)}
      >
        <div className={styles.groupHeading}>
          <div>
            <p>创建模型组并添加候选模型后，在任务输入框的模型菜单中选择该组。</p>
          </div>
          <ActionButton
            aria-label="新建模型组"
            icon={<Plus size={14} aria-hidden="true" />}
            disabled={state.settings === undefined || port.models.length === 0}
            onClick={(event) => {
              editTrigger.current = event.currentTarget;
              setEditing(null);
            }}
          >
            新建模型组
          </ActionButton>
        </div>
        {groups.length > 0 ? (
          <Input
            disabled={port.models.length === 0}
            aria-label="搜索模型组"
            placeholder="搜索模型组"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            allowClear
          />
        ) : null}
        {state.loading && state.settings === undefined ? (
          <p className={styles.groupCard} role="status">
            正在读取模型组…
          </p>
        ) : null}
        {state.error !== '' ? (
          <div className={styles.groupCard} role="alert">
            {state.error}
            <ActionButton onClick={() => void state.reload()}>重试</ActionButton>
          </div>
        ) : null}
        {state.error === '' && !(state.loading && state.settings === undefined) ? (
          <div className={styles.groupCard}>
            {groups.length === 0 ? (
              <p role="status">
                尚无模型组。选择“新建模型组”，填写名称并勾选候选模型，即可保存使用。
              </p>
            ) : null}
            {groups.length > 0 && shown.length === 0 ? (
              <p role="status">没有匹配的模型组。</p>
            ) : null}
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
                  <ActionButton
                    disabled={port.models.length === 0}
                    onClick={(event) => {
                      editTrigger.current = event.currentTarget;
                      setEditing(group);
                    }}
                  >
                    编辑
                  </ActionButton>
                  <ActionButton
                    disabled={port.models.length === 0}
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
                  <ActionButton
                    danger
                    disabled={port.models.length === 0}
                    onClick={() => setRemoving(group)}
                  >
                    删除
                  </ActionButton>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>
      {editing === undefined ? (
        <SettingsGroup title="如何选择模型">
          <SettingsRow
            title="按顺序"
            description="从列表顶部选择首个配置可用的模型；请求失败后不会自动切换。"
          >
            {null}
          </SettingsRow>
          <SettingsRow
            title="轮流与权重"
            description="轮流按候选顺序选择；加权轮流按权重比例分配选择次数。每次只调用一个模型。"
          >
            {null}
          </SettingsRow>
          <SettingsRow
            title="选择时机"
            description="“任务期间固定”会沿用首次选中的模型；“每次新输入重选”会在您发送新输入时重新选择。"
          >
            {null}
          </SettingsRow>
        </SettingsGroup>
      ) : null}
      {editing === undefined ? null : (
        <ModelGroupEditor
          key={editing?.id ?? 'new'}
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
      )}
      {preview === '' ? null : (
        <div role="status" className={styles.preview}>
          预览：{preview}
        </div>
      )}
      {failure === '' ? null : (
        <div role="alert" className={styles.error}>
          {failure}
        </div>
      )}
      {history.length > 0 ? (
        <SettingsGroup title="最近选择" description="仅显示实际采用记录，不将预览记作任务选择。">
          {history.slice(0, 10).map((one) => (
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
          ))}
        </SettingsGroup>
      ) : null}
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
