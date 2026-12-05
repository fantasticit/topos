import { Input, InputNumber, Select, Switch } from 'antd';
import { ChoiceStrip, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { LocalScript } from '../../execution-config.js';
import type { AutomationDraft } from '../model/automation-draft.js';

export interface BindingSession {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly title?: string | undefined;
}
const blankScript = (): LocalScript => ({ runtime: 'sh', path: '', args: [], timeoutMs: 120000 });
/** 脚本参数逐行输入，不经过 Shell 拼接；真实执行仍由宿主做授权与路径校验。 */
export function AutomationExecutionFields({
  value,
  patch,
  sessions,
  showMethod = true,
}: {
  value: AutomationDraft;
  patch(next: Partial<AutomationDraft>): void;
  sessions?: readonly BindingSession[] | undefined;
  showMethod?: boolean;
}) {
  const script = value.execution?.script;
  const choices = (sessions ?? [])
    .filter((one) => one.workspaceId === value.workspaceId)
    .map((one) => ({ value: one.sessionId, label: one.title || '未命名任务' }));
  const selected = value.binding?.sessionId;
  if (selected !== undefined && !choices.some((one) => one.value === selected)) {
    choices.push({ value: selected, label: '原绑定任务（不可访问）' });
  }
  return (
    <SettingsGroup title={showMethod ? '执行方式' : '运行选项'}>
      {showMethod ? <AutomationExecutionMethod value={value} patch={patch} /> : null}
      {script === undefined ? null : (
        <ScriptFields
          label="脚本"
          value={script}
          onChange={(next) => patch({ execution: { kind: 'script', script: next } })}
        />
      )}
      <SettingsRow
        title="前置检查"
        description="退出码为 0 时继续，为 2 时跳过，其余情况阻止运行。"
      >
        <Switch
          aria-label="前置检查"
          checked={value.precheck !== undefined}
          onChange={(enabled) => patch({ precheck: enabled ? blankScript() : undefined })}
        />
      </SettingsRow>
      {value.precheck === undefined ? null : (
        <ScriptFields
          label="前检"
          value={value.precheck}
          onChange={(precheck) => patch({ precheck })}
        />
      )}
      <SettingsRow title="运行目标" description="原任务归档或不可访问时会停用自动化。">
        <Select
          aria-label="运行目标"
          value={value.binding?.kind ?? 'new'}
          options={[
            { value: 'new', label: '每次新建任务' },
            { value: 'persistent', label: '复用专用任务' },
            { value: 'existing', label: '选择已有任务' },
          ]}
          onChange={(kind: 'new' | 'persistent' | 'existing') => patch({ binding: { kind } })}
        />
      </SettingsRow>
      {value.binding?.kind !== 'existing' ? null : (
        <SettingsRow
          title="绑定任务"
          description={
            sessions === undefined ? '任务目录不可用，请重新打开自动化后重试。' : undefined
          }
        >
          <Select
            aria-label="绑定任务"
            value={value.binding.sessionId ?? null}
            placeholder="请选择当前工作区的任务"
            disabled={sessions === undefined}
            options={choices}
            onChange={(sessionId: string) => patch({ binding: { kind: 'existing', sessionId } })}
          />
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
/** 首屏直接选择执行方式；不依赖模型配置也能创建本机脚本任务。 */
export function AutomationExecutionMethod({
  value,
  patch,
  inline = false,
}: {
  value: AutomationDraft;
  patch(next: Partial<AutomationDraft>): void;
  inline?: boolean;
}) {
  const choice = (
    <ChoiceStrip
      label="执行方式"
      value={value.execution === undefined ? 'prompt' : 'script'}
      items={[
        { id: 'prompt', label: '模型任务' },
        { id: 'script', label: '本机脚本' },
      ]}
      onChange={(kind) =>
        patch({
          execution: kind === 'script' ? { kind: 'script', script: blankScript() } : undefined,
        })
      }
    />
  );
  return inline ? (
    choice
  ) : (
    <SettingsRow title="执行方式" density="compact">
      {choice}
    </SettingsRow>
  );
}

function ScriptFields({
  label,
  value,
  onChange,
}: {
  label: string;
  value: LocalScript;
  onChange(value: LocalScript): void;
}) {
  return (
    <>
      <SettingsRow title={`${label}运行时`}>
        <Select
          aria-label={`${label}运行时`}
          value={value.runtime}
          options={[
            { value: 'sh', label: 'Shell' },
            { value: 'node', label: 'Node.js' },
          ]}
          onChange={(runtime) => onChange({ ...value, runtime })}
        />
      </SettingsRow>
      <SettingsRow title={`${label}文件`} description="填写工作区内相对路径。">
        <Input
          aria-label={`${label}文件`}
          value={value.path}
          onChange={(event) => onChange({ ...value, path: event.target.value })}
        />
      </SettingsRow>
      <SettingsRow title={`${label}参数`} description="每行一个参数，空格保留在同一参数内。">
        <Input.TextArea
          aria-label={`${label}参数`}
          rows={2}
          value={value.args.join('\n')}
          onChange={(event) =>
            onChange({
              ...value,
              args: event.target.value === '' ? [] : event.target.value.split('\n'),
            })
          }
        />
      </SettingsRow>
      <SettingsRow title={`${label}超时（秒）`}>
        <InputNumber
          aria-label={`${label}超时（秒）`}
          min={1}
          max={3600}
          value={value.timeoutMs / 1000}
          onChange={(seconds) => onChange({ ...value, timeoutMs: (seconds ?? 0) * 1000 })}
        />
      </SettingsRow>
    </>
  );
}
