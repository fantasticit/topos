import { useState } from 'react';
import { ActionButton, Checkbox, EditorDialog, SelectField } from '@topos/ui/v6.js';
import { useSystemSettings } from '../application/system-context.js';
import type { ExternalDrafts, ShareDraft } from '../model/system-types.js';
import { Notice } from './SystemPrimitives.js';
import styles from './system-settings.module.css';
import { taskKey } from '../model/system-page.js';

export function RemoteScopeDraftDialog(props: {
  data: ExternalDrafts;
  active: boolean;
  onClose(): void;
  saved(): Promise<void>;
  dirty(value: boolean): void;
}) {
  const { port, sources } = useSystemSettings();
  const [selected, setSelected] = useState(props.data.remote.selectedSourceKeys);
  const [revision] = useState(props.data.remote.revision);
  const submit = async () => {
    if (!port) {
      throw new Error('后台服务未连接');
    }
    await port.request('external.drafts.remote.save', {
      revision,
      selectedSourceKeys: selected,
    });
    props.dirty(false);
    await props.saved();
  };
  return (
    <EditorDialog
      open={props.active}
      title="远程访问范围草稿"
      onClose={props.onClose}
      onSubmit={submit}
      submitLabel="保存本机草稿"
      disabled={!port}
    >
      <div className={styles.checks}>
        <Notice>
          远程服务未连接，没有可信设备。此处仅保存来源范围意图，不开放端口或共享密钥。
        </Notice>
        {sources.length ? (
          sources.map((one) => (
            <Checkbox
              key={one.id}
              checked={selected.includes(one.id)}
              onChange={(event) => {
                props.dirty(true);
                setSelected((old) =>
                  event.target.checked ? [...old, one.id] : old.filter((key) => key !== one.id),
                );
              }}
            >
              {one.displayName}
            </Checkbox>
          ))
        ) : (
          <p>暂无可选择的模型来源。请先配置实际来源。</p>
        )}
        {selected.some((key) => !sources.some((one) => one.id === key)) ? (
          <Notice>
            草稿中包含已不可用的来源。保存前请移除失效范围。
            <ActionButton
              onClick={() => {
                setSelected((old) => old.filter((key) => sources.some((one) => one.id === key)));
                props.dirty(true);
              }}
            >
              移除已不可用来源
            </ActionButton>
          </Notice>
        ) : null}
      </div>
    </EditorDialog>
  );
}
export function TaskShareDraftDialog(props: {
  data: ExternalDrafts;
  active: boolean;
  draft?: ShareDraft | undefined;
  onClose(): void;
  saved(): Promise<void>;
  dirty(value: boolean): void;
}) {
  const { port, tasks } = useSystemSettings();
  const [revision] = useState(props.data.shared.revision);
  const [index, setIndex] = useState(() => (props.draft ? taskKey(props.draft) : ''));
  const [days, setDays] = useState<1 | 7>(props.draft?.validityDays ?? 7);
  const task = tasks.find((one) => taskKey(one) === index);
  const valid = index !== '' && task !== undefined;
  const submit = async () => {
    if (!port || !valid) {
      throw new Error('任务不可用');
    }
    await port.request('external.drafts.task.save', {
      revision,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId,
      access: 'read-only',
      validityDays: days,
      includeResultRefs: [],
    });
    props.dirty(false);
    await props.saved();
  };
  return (
    <EditorDialog
      open={props.active}
      title="共享任务范围草稿"
      onClose={props.onClose}
      onSubmit={submit}
      submitLabel="保存本机草稿"
      disabled={!port || !valid}
    >
      <div className={styles.checks}>
        <SelectField
          label="任务"
          value={index}
          onChange={(event) => {
            setIndex(event.target.value);
            props.dirty(true);
          }}
        >
          <option value="">选择真实任务</option>
          {index && !valid ? (
            <option value={index} disabled>
              所选任务已不可用
            </option>
          ) : null}
          {tasks.map((one) => (
            <option key={taskKey(one)} value={taskKey(one)}>
              {one.title || '未命名任务'}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="期望有效期"
          value={days}
          onChange={(event) => {
            setDays(Number(event.target.value) as 1 | 7);
            props.dirty(true);
          }}
        >
          <option value={7}>7天</option>
          <option value={1}>1天</option>
        </SelectField>
        <Notice>
          仅保存只读范围和有效期意图；当前不会生成链接、倒计时或远程授权。结果引用能力尚不可用，不包含原始资料、结果文件或模型密钥。
        </Notice>
      </div>
    </EditorDialog>
  );
}
