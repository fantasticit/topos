import { AutomationExecutionRecord } from './AutomationExecutionRecord.js';
import type { AutomationControlBridge } from '../data/automation-types.js';
import type { BindingSession } from './AutomationExecutionFields.js';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Popover } from 'antd';
import { Plus, ArrowsClockwise, Play, Timer, Gear } from '@phosphor-icons/react';
import { mentionPlainText } from '@topos/ui/shared/lib/mention.js';
import {
  ActionButton,
  CollectionShell,
  DangerConfirmation,
  SettingsGroup,
  SettingsRow,
  Switch,
} from '@topos/ui/v6.js';
import type {
  LaunchpadAsset,
  ListedModel,
  ListedWorkspace,
  SummonCard,
} from '@topos/ui/surface.js';
import type { ConnectorPort } from '../model/connector-port.js';
import type { AutomationPort } from '../application/use-automation.js';
import {
  emptyAutomation,
  triggerTextOf,
  nextRunTextOf,
  executionScopeLabelOf,
  runStatusLabelOf,
  type AutomationTaskView,
  type AutomationRunView,
} from '../model/automation-view.js';
import { AUTOMATION_TEMPLATES } from '../model/automation-templates.js';
import { AutomationMissedNote } from './AutomationFacts.js';
import { AutomationEditorDialog } from './AutomationEditorDialog.js';
import styles from './automation-v6.module.css';

export interface AutomationEditorContext {
  readonly sessions?: readonly BindingSession[] | undefined;
  readonly connectors?: ConnectorPort | undefined;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly skills: readonly LaunchpadAsset[];
  readonly summons: readonly SummonCard[];
  readonly onConfigureModel: () => void;
  readonly onManageSkills: () => void;
  readonly onChatCreate?: (() => void) | undefined;
}
export interface AutomationKeepAwake {
  readonly enabled: boolean;
  readonly onChange?: ((enabled: boolean) => Promise<void>) | undefined;
}
interface PaneProps {
  readonly configuration?: ReactNode;
  readonly executionBridge?: AutomationControlBridge | undefined;
  readonly onOpenRun?:
    ((target: { workspaceId: string; sessionId: string }) => Promise<unknown>) | undefined;
  readonly automation?: AutomationPort | undefined;
  readonly editor?: AutomationEditorContext | undefined;
  readonly keepAwake?: AutomationKeepAwake | undefined;
}
/** 真实调度快照驱动列表与详情；窄窗返回保持集合壳的搜索和焦点。 */
export function AutomationPane(props: PaneProps) {
  const port: AutomationPort = props.automation ?? emptyAutomation();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('tasks');
  const [selected, setSelected] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (selected === undefined) {
      origin.current?.focus();
    } else {
      root.current?.querySelector<HTMLHeadingElement>('[data-automation-detail] h2')?.focus();
    }
  }, [selected]);
  const tasks = port.tasks.filter((task) =>
    task.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const task = tasks.find((one) => one.taskId === selected) ?? tasks[0];
  const ready = port.service.state !== 'unknown';
  let status = collectionStatus(port.error, ready, port.tasks.length, tasks.length);
  const normalized = query.trim().toLocaleLowerCase();
  const templates = AUTOMATION_TEMPLATES.filter((one) =>
    `${one.name} ${one.description}`.toLocaleLowerCase().includes(normalized),
  );
  const runs = port.runs.filter((one) => one.taskName.toLocaleLowerCase().includes(normalized));
  if (tab === 'templates') {
    status = collectionStatus('', true, AUTOMATION_TEMPLATES.length, templates.length);
  }
  if (tab === 'local') {
    status = 'ready';
  }
  if (tab === 'runs') {
    status = collectionStatus(port.error, ready, port.runs.length, runs.length);
  }
  if (props.automation === undefined && tab !== 'templates' && tab !== 'local') {
    status = 'empty';
  }
  const detail =
    task === undefined ? null : (
      <AutomationDetail
        task={task}
        executionBridge={props.executionBridge}
        port={port}
        workspaces={props.editor?.workspaces ?? []}
        onOpenRun={props.onOpenRun}
      />
    );
  return (
    <div className={styles.page} ref={root}>
      {port.capabilityDisabled || port.service.state !== 'running' ? (
        <p role="status">
          {port.capabilityDisabled
            ? '自动化已停用，请在插件设置中启用。'
            : port.service.detail || '后台服务未连接，当前无法确认任务是否会按时执行。'}
        </p>
      ) : null}
      <CollectionShell
        title="自动化"
        headingPresentation="toolbar"
        headingCount={port.tasks.length}
        searchPresentation="expandable"
        query={query}
        onQuery={setQuery}
        layout="rows"
        tabs={{
          label: '自动化视图',
          value: tab,
          items: [
            { id: 'tasks', label: '全部自动化' },
            { id: 'templates', label: '任务模板' },
            { id: 'runs', label: '运行记录' },
            ...(props.configuration === undefined ? [] : [{ id: 'local', label: '本机配置' }]),
          ],
          onChange: (next) => {
            setTab(next);
            setSelected(undefined);
          },
        }}
        actions={
          <>
            {props.keepAwake === undefined ? null : (
              <Popover
                trigger="click"
                placement="bottomRight"
                title="运行设置"
                content={
                  <div className={styles.runtimeSettings}>
                    <KeepAwakeSettings value={props.keepAwake} />
                  </div>
                }
              >
                <ActionButton emphasis="tool" aria-label="运行设置" icon={<Gear size={16} />} />
              </Popover>
            )}
            <ActionButton
              emphasis="tool"
              aria-label="刷新自动化"
              icon={<ArrowsClockwise size={16} />}
              disabled={port.onRefresh === undefined}
              onClick={port.onRefresh}
            />
            {props.editor?.onChatCreate === undefined ? null : (
              <ActionButton onClick={props.editor.onChatCreate}>对话创建</ActionButton>
            )}
            <ActionButton
              emphasis="primary"
              icon={<Plus size={16} />}
              data-automation-new
              disabled={port.onNew === undefined}
              onClick={() => port.onNew?.()}
            >
              新建自动化
            </ActionButton>
          </>
        }
        status={status}
        empty={{
          title: tab === 'runs' ? '暂无运行记录' : '尚无自动化',
          description: '新建自动化，设置任务内容和执行时间。',
          icons: [<Timer key="timer" size={28} />],
        }}
        error={{ message: port.error, retry: () => port.onRefresh?.() }}
      >
        {port.actionError ? <p role="alert">{port.actionError}</p> : null}
        {tab === 'tasks' ? (
          <div className={styles.split} data-detail-open={selected !== undefined}>
            <div className={styles.list}>
              {tasks.map((one) => (
                <button
                  type="button"
                  className={styles.item}
                  key={one.taskId}
                  data-automation-task={one.taskId}
                  aria-pressed={task?.taskId === one.taskId}
                  onClick={(event) => {
                    origin.current = event.currentTarget;
                    setSelected(one.taskId);
                  }}
                >
                  <strong>{one.name}</strong>
                  <span>
                    {triggerTextOf(one.trigger, one.timeZone)} ·{' '}
                    {one.enabled ? nextRunTextOf(one.nextRun, one.timeZone) : '已停用'}
                  </span>
                </button>
              ))}
            </div>
            <div className={styles.detail}>
              <ActionButton className={styles.back ?? ''} onClick={() => setSelected(undefined)}>
                返回列表
              </ActionButton>
              {detail}
            </div>
          </div>
        ) : null}
        {tab === 'templates'
          ? AUTOMATION_TEMPLATES.filter((one) =>
              `${one.name}${one.description}`.includes(query),
            ).map((one) => (
              <article className={styles.template} key={one.id}>
                <h2>{one.name}</h2>
                <p>{one.description}</p>
                <ActionButton
                  disabled={port.onNew === undefined}
                  onClick={() => port.onNew?.(one.draft)}
                >
                  使用模板
                </ActionButton>
              </article>
            ))
          : null}
        {tab === 'local' ? props.configuration : null}
        {tab === 'runs' ? (
          <RunHistory runs={runs} onOpen={props.onOpenRun} bridge={props.executionBridge} />
        ) : null}
      </CollectionShell>
      {port.editing === undefined || props.editor === undefined ? null : (
        <AutomationEditorDialog
          editing={port.editing}
          context={props.editor}
          error={port.actionError ?? ''}
        />
      )}
    </div>
  );
}
export function AutomationRoute(props: PaneProps & { readonly route: string }) {
  return props.route === 'automation' ? <AutomationPane {...props} /> : null;
}
function KeepAwakeSettings({ value }: { value: AutomationKeepAwake }) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const change = async (enabled: boolean) => {
    if (pending.current || value.onChange === undefined) {
      return;
    }
    pending.current = true;
    setSaving(true);
    setFailed(false);
    try {
      await value.onChange(enabled);
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  return (
    <SettingsRow title="允许锁屏运行" description="设备休眠时无法按时执行；退出应用后不再执行。">
      {failed ? <span role="alert">设置未能保存，请重试。</span> : null}
      <Switch
        aria-label="允许锁屏运行"
        checked={value.enabled}
        loading={saving}
        disabled={saving || value.onChange === undefined}
        onChange={(enabled) => void change(enabled)}
      />
    </SettingsRow>
  );
}
function AutomationDetail({
  onOpenRun,
  task,
  port,
  workspaces,
  executionBridge,
}: {
  onOpenRun?: PaneProps['onOpenRun'];
  executionBridge?: AutomationControlBridge | undefined;
  task: AutomationTaskView;
  port: AutomationPort;
  workspaces: readonly ListedWorkspace[];
}) {
  const [deleting, setDeleting] = useState(false);
  const blocked =
    !task.enabled ||
    port.capabilityDisabled ||
    port.service.state !== 'running' ||
    port.onRunNow === undefined;
  return (
    <article className={styles.detailBody} data-automation-detail={task.taskId}>
      <header className={styles.detailHead}>
        <div>
          <h2 tabIndex={-1}>{task.name}</h2>
          <p>
            {task.workspaceId === undefined
              ? '未绑定工作区'
              : (workspaces.find((one) => one.id === task.workspaceId)?.name ?? '工作区不可用')}
          </p>
        </div>
        <div className={styles.actions}>
          <ActionButton
            icon={<Play size={14} />}
            disabled={blocked || port.runningTaskId !== undefined}
            loading={port.runningTaskId === task.taskId}
            data-automation-run={task.taskId}
            onClick={() => port.onRunNow?.(task.taskId)}
          >
            运行一次
          </ActionButton>
          <ActionButton
            data-automation-edit={task.taskId}
            disabled={port.onEdit === undefined}
            onClick={() => port.onEdit?.(task.taskId)}
          >
            编辑
          </ActionButton>
          <ActionButton
            data-automation-toggle={task.taskId}
            disabled={port.onSetEnabled === undefined}
            onClick={() => port.onSetEnabled?.(task.taskId, !task.enabled)}
          >
            {task.enabled ? '停用' : '启用'}
          </ActionButton>
        </div>
      </header>
      <AutomationMissedNote task={task} />
      <SettingsGroup title="执行规则">
        <SettingsRow title="任务内容">
          <p className={styles.prompt}>
            {task.prompt === undefined
              ? '任务内容尚未读取，请打开编辑查看。'
              : mentionPlainText(task.prompt)}
          </p>
        </SettingsRow>
        <SettingsRow title="执行时间" description={task.timeZone}>
          <span>{triggerTextOf(task.trigger, task.timeZone)}</span>
        </SettingsRow>
        <SettingsRow title="下一次运行">
          <span>{nextRunTextOf(task.nextRun, task.timeZone)}</span>
        </SettingsRow>
        <SettingsRow title="运行权限">
          <span>{executionScopeLabelOf(task.approvedMode, task.networkRead)}</span>
        </SettingsRow>
      </SettingsGroup>
      <section>
        <h3>最近运行</h3>
        <RunHistory
          runs={port.runs.filter((one) => one.taskId === task.taskId)}
          onOpen={onOpenRun}
          bridge={executionBridge}
        />
      </section>
      <ActionButton
        danger
        disabled={port.onDelete === undefined}
        data-automation-delete={task.taskId}
        onClick={() => setDeleting(true)}
      >
        删除自动化
      </ActionButton>
      {deleting ? (
        <DangerConfirmation
          open
          title="删除自动化"
          confirmLabel="删除"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            port.onDelete?.(task.taskId);
          }}
        >
          <p>删除后无法恢复，已有运行记录会保留。</p>
        </DangerConfirmation>
      ) : null}
    </article>
  );
}
function RunHistory({
  runs,
  onOpen,
  bridge,
}: {
  runs: readonly AutomationRunView[];
  onOpen?: PaneProps['onOpenRun'];
  bridge?: AutomationControlBridge | undefined;
}) {
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<string>();
  if (runs.length === 0) {
    return <p role="status">暂无运行记录。</p>;
  }
  return (
    <div className={styles.history}>
      {error ? <p role="alert">任务暂时无法打开。请检查工作区与连接后重试。</p> : null}
      {[...runs]
        .sort((a, b) => b.at - a.at)
        .map((run) => (
          <div key={`${run.taskId}:${run.windowKey}`} data-automation-run-status={run.status}>
            <div>
              <strong>{run.taskName}</strong>
              <p>{new Date(run.at).toLocaleString()}</p>
            </div>
            <span>{runStatusLabelOf(run.status)}</span>
            {run.target && onOpen ? (
              <ActionButton
                emphasis="tool"
                onClick={() => {
                  setError(false);
                  void onOpen(run.target!).catch(() => setError(true));
                }}
              >
                打开任务
              </ActionButton>
            ) : null}
            {bridge === undefined ? null : (
              <ActionButton
                onClick={() => setSelected(selected === run.windowKey ? undefined : run.windowKey)}
              >
                执行输出
              </ActionButton>
            )}
            {bridge === undefined || selected !== run.windowKey ? null : (
              <AutomationExecutionRecord
                bridge={bridge}
                taskId={run.taskId}
                windowKey={run.windowKey}
              />
            )}
            {run.detail === undefined ? null : <p>{run.detail}</p>}
          </div>
        ))}
    </div>
  );
}

function collectionStatus(error: string, ready: boolean, total: number, visible: number) {
  if (error !== '') {
    return 'error' as const;
  }
  if (!ready) {
    return 'loading' as const;
  }
  if (total === 0) {
    return 'empty' as const;
  }
  return visible === 0 ? ('no-results' as const) : ('ready' as const);
}
