import { useCallback, useEffect, useRef, useState } from 'react';
import { randomSurfaceId } from '@topos/plugin-ui-api';
import {
  ActionButton,
  Checkbox,
  DangerConfirmation,
  EditorDialog,
  SelectField,
  SettingsGroup,
  SettingsRow,
  Switch,
} from '@topos/ui/v6.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import type { SummaryDraft, SummaryPolicyView, SummaryPort } from '../model/summary-port.js';
import type { ConnectorListing } from '../model/connector-types.js';

const ISSUES = {
  'target-unavailable': '接收目标不可用，请检查消息通道连接或重新选择会话。',
  'terminal-read-failed': '暂时无法读取任务状态，请检查服务连接。',
  'persistence-failed': '投递记录未能保存，请检查存储后重试。',
};
export function ChannelSummarySettings({
  port,
  data,
}: {
  port: SummaryPort | undefined;
  data: ConnectorListing;
}) {
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<SummaryPort['load']>>>();
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState<SummaryPolicyView>();
  const [draft, setDraft] = useState<SummaryDraft>();
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    try {
      const result = await port?.load();
      if (current === generation.current) {
        setSnapshot(result);
        setError('');
      }
    } catch {
      if (current === generation.current) {
        setError('通知设置读取失败，请重试。');
      }
    }
  }, [port]);
  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);
  const available = snapshot?.available === true;
  return (
    <SettingsGroup
      title="通知范围"
      description="仅发送任务完成或失败的状态摘要。正文与附件需要单独授权。"
    >
      <ActionButton onClick={() => void load()}>刷新通知设置</ActionButton>
      {error === '' ? null : (
        <div role="alert">
          {error}
          <ActionButton onClick={() => void load()}>重试</ActionButton>
        </div>
      )}
      {snapshot === undefined && port !== undefined && error === '' ? (
        <WaitSkeleton label="正在读取通知设置" />
      ) : null}
      {!available ? <p role="status">任务状态服务尚未连接，暂时无法配置摘要通知。</p> : null}
      {snapshot?.policies.map((policy) => (
        <SummaryRow
          key={policy.id}
          policy={policy}
          data={data}
          onRemove={() => setRemoving(policy)}
          onEdit={() => setDraft({ ...policy, expectedRevision: policy.revision })}
        />
      ))}
      {snapshot?.policies.length === 0 ? <p>尚未配置任务摘要通知。</p> : null}
      <ActionButton
        data-testid="summary-create"
        disabled={!available}
        onClick={() =>
          setDraft({
            id: randomSurfaceId(),
            expectedRevision: 0,
            workspaceId: '',
            bindingId: '',
            enabled: true,
            events: ['completed', 'failed'],
          })
        }
      >
        添加摘要通知
      </ActionButton>
      {removing === undefined || port === undefined ? null : (
        <DangerConfirmation
          open
          title="删除摘要通知"
          confirmLabel="删除"
          onClose={() => setRemoving(undefined)}
          onConfirm={async () => {
            await port.remove(removing.id, removing.revision);
            await load();
          }}
        >
          <p>此设置将被删除，尚未发送的摘要通知将取消。</p>
        </DangerConfirmation>
      )}
      {draft === undefined || port === undefined ? null : (
        <SummaryEditor
          key={draft.id}
          initial={draft}
          port={port}
          data={data}
          onClose={() => setDraft(undefined)}
          onSaved={load}
        />
      )}
    </SettingsGroup>
  );
}
function SummaryRow({
  policy,
  data,
  onEdit,
  onRemove,
}: {
  policy: SummaryPolicyView;
  data: ConnectorListing;
  onEdit(): void;
  onRemove(): void;
}) {
  const target = data.bindings.find((one) => one.id === policy.bindingId);
  const connection = data.connections.find((one) => one.id === target?.connectionId);
  const workspace = data.workspaces.find((one) => one.id === policy.workspaceId);
  return (
    <SettingsRow
      title={`${workspace?.name ?? '工作区不可用'} · ${connection?.name ?? '消息通道不可用'}`}
      description={
        policy.issue === undefined
          ? `${policy.enabled ? '已启用' : '已停用'} · ${target?.conversation ?? '接收会话不可用'}`
          : ISSUES[policy.issue]
      }
    >
      <ActionButton onClick={onEdit}>配置通知</ActionButton>
      <ActionButton danger onClick={onRemove}>
        删除通知
      </ActionButton>
    </SettingsRow>
  );
}
function SummaryEditor({
  initial,
  port,
  data,
  onClose,
  onSaved,
}: {
  initial: SummaryDraft;
  port: SummaryPort;
  data: ConnectorListing;
  onClose(): void;
  onSaved(): Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const targets = data.bindings.filter(
    (binding) =>
      binding.workspaceId === draft.workspaceId &&
      data.connections.some(
        (one) => one.id === binding.connectionId && one.send && one.health === 'ready',
      ),
  );
  const valid = targets.some((one) => one.id === draft.bindingId);
  const blocked =
    draft.workspaceId === '' ||
    draft.bindingId === '' ||
    (draft.enabled && (!valid || draft.events.length === 0));
  const changeEvent = (event: 'completed' | 'failed', checked: boolean) =>
    setDraft({
      ...draft,
      events: checked ? [...draft.events, event] : draft.events.filter((one) => one !== event),
    });
  return (
    <EditorDialog
      open
      title="摘要通知"
      onClose={onClose}
      disabled={blocked}
      onSubmit={async () => {
        await port.save(draft);
        await onSaved();
      }}
    >
      <SelectField
        label="工作区"
        data-testid="summary-workspace"
        value={draft.workspaceId}
        onChange={(event) => setDraft({ ...draft, workspaceId: event.target.value, bindingId: '' })}
      >
        <option value="">选择工作区</option>
        {data.workspaces.map((one) => (
          <option key={one.id} value={one.id}>
            {one.name}
          </option>
        ))}
      </SelectField>
      <SelectField
        label="接收会话"
        data-testid="summary-target"
        value={draft.bindingId}
        onChange={(event) => setDraft({ ...draft, bindingId: event.target.value })}
      >
        <option value="">选择已连接的会话</option>
        {targets.map((one) => (
          <option key={one.id} value={one.id}>
            {data.connections.find((connection) => connection.id === one.connectionId)?.name} ·{' '}
            {one.conversation}
          </option>
        ))}
      </SelectField>
      {targets.length === 0 ? (
        <p role="status">尚无可发送消息的会话，请先连接消息通道并建立会话。</p>
      ) : null}
      <SettingsRow title="启用摘要通知">
        <Switch
          checked={draft.enabled}
          onChange={(enabled) => setDraft({ ...draft, enabled })}
          aria-label="启用摘要通知"
        />
      </SettingsRow>
      <Checkbox
        checked={draft.events.includes('completed')}
        onChange={(event) => changeEvent('completed', event.target.checked)}
      >
        任务完成
      </Checkbox>
      <Checkbox
        checked={draft.events.includes('failed')}
        onChange={(event) => changeEvent('failed', event.target.checked)}
      >
        任务失败
      </Checkbox>
      <p>新通知从保存后开始接收，不补发历史记录。</p>
    </EditorDialog>
  );
}
