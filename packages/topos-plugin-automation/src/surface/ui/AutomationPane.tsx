import { useTemplateNavigation } from './use-template-navigation.js';
import { CollectionSearch } from '@topos/ui/shared/ui/CollectionSearch.js';
import { usePageLocation, type PageLocationPort } from '@topos/ui/shared/ui/use-page-location.js';
import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { AutomationExecutionRecord } from './AutomationExecutionRecord.js';
import type { AutomationControlBridge } from '../data/automation-types.js';
import type { BindingSession } from './AutomationExecutionFields.js';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshCw, Play, Timer, Pencil, Pause } from '@topos/ui/icons.js';
import { mentionPlainText } from '@topos/ui/shared/lib/mention.js';
import { ActionButton, DangerConfirmation, SettingsRow, Switch } from '@topos/ui/v6.js';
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
  listNextTextOf,
  executionScopeLabelOf,
  runStatusLabelOf,
  type AutomationTaskView,
  type AutomationRunView,
} from '../model/automation-view.js';
import { AutomationMissedNote } from './AutomationFacts.js';
import { isWebhookRunKey } from '@topos/plugin-automation';
import { AutomationEditorRoute, NewAutomationButton } from './AutomationEditorRoute.js';
import styles from './automation-v6.module.css';

export interface AutomationEditorContext {
  readonly sessions?: readonly BindingSession[] | undefined;
  readonly connectors?: ConnectorPort | undefined;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly skills: readonly LaunchpadAsset[];
  readonly summons: readonly SummonCard[];
  readonly onConfigureModel: () => void;
  readonly onManageExtensions?: (() => void) | undefined;
  readonly onManageSkills: () => void;
  readonly onChatCreate?: (() => void) | undefined;
  /** 编辑页读写 Webhook 地址、密钥与端口所用的控制通道；缺席时该区只显示保存提示。 */
  readonly bridge?: AutomationControlBridge | undefined;
}
export interface AutomationKeepAwake {
  readonly enabled: boolean;
  readonly onChange?: ((enabled: boolean) => Promise<void>) | undefined;
}
interface PaneProps {
  readonly location?: PageLocationPort;
  readonly view?: 'tasks' | 'settings' | undefined;
  readonly configuration?: ReactNode;
  readonly executionBridge?: AutomationControlBridge | undefined;
  readonly onOpenRun?:
    ((target: { workspaceId: string; sessionId: string }) => Promise<unknown>) | undefined;
  readonly automation?: AutomationPort | undefined;
  readonly editor?: AutomationEditorContext | undefined;
  readonly keepAwake?: AutomationKeepAwake | undefined;
}
/** 真实调度快照驱动列表与详情；窄窗返回保持列表焦点。 */
export function AutomationPane(props: PaneProps) {
  const port: AutomationPort = props.automation ?? emptyAutomation();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const templates = useTemplateNavigation(port, props.editor !== undefined, () =>
    setCreating(true),
  );
  const [selected, setSelected] = usePageLocation<string | undefined>(props.location, undefined);
  const root = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  const editorOrigin = useRef<HTMLElement | null>(null);
  const pendingSavedTarget = useRef<string | undefined>(undefined);
  const restoreEditorFocus = (savedTaskId?: string) => {
    if (savedTaskId !== undefined) {
      pendingSavedTarget.current = savedTaskId;
      setQuery('');
      setSelected(savedTaskId);
      return;
    }
    requestAnimationFrame(() => {
      const target = editorOrigin.current?.isConnected
        ? editorOrigin.current
        : root.current?.querySelector<HTMLElement>('[data-automation-new]');
      target?.focus();
    });
  };
  useEffect(() => {
    if (selected === undefined) {
      origin.current?.focus();
    } else {
      root.current?.querySelector<HTMLHeadingElement>('[data-automation-detail] h2')?.focus();
    }
  }, [selected]);
  useEffect(() => {
    const taskId = pendingSavedTarget.current;
    if (taskId === undefined || port.editing !== undefined) {
      return;
    }
    const target = Array.from(
      root.current?.querySelectorAll<HTMLButtonElement>('[data-automation-task]') ?? [],
    ).find((element) => element.dataset.automationTask === taskId);
    if (target !== undefined) {
      pendingSavedTarget.current = undefined;
      origin.current = target;
      target.scrollIntoView?.({ block: 'nearest' });
      target.focus({ preventScroll: true });
    }
  }, [port.tasks, port.editing]);
  const beginCreate = () => {
    editorOrigin.current = document.activeElement as HTMLElement;
    if (port.onNew !== undefined && props.editor !== undefined) {
      port.onNew();
    } else {
      setCreating(true);
    }
  };
  const tasks = port.tasks.filter((one) =>
    `${one.name} ${one.prompt ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const task = tasks.find((one) => one.taskId === selected) ?? tasks[0];
  const groups = [...new Set(tasks.map((one) => one.workspaceId))];
  const detail =
    task === undefined ? null : (
      <AutomationDetail
        key={task.taskId}
        task={task}
        executionBridge={props.executionBridge}
        port={port}
        workspaces={props.editor?.workspaces ?? []}
        models={props.editor?.models ?? []}
        onOpenRun={props.onOpenRun}
      />
    );
  if (props.view === 'settings') {
    return (
      <div className={styles.preferences}>
        {props.keepAwake === undefined ? null : <KeepAwakeSettings value={props.keepAwake} />}
        {props.configuration}
      </div>
    );
  }
  return (
    <>
      {templates.page}
      <div
        style={templates.page || port.editing || creating ? { display: 'none' } : undefined}
        className={styles.page}
        ref={root}
        onClickCapture={(event) => {
          const button = (event.target as HTMLElement).closest('button');
          if (button !== null) {
            editorOrigin.current = button;
          }
        }}
      >
        {port.capabilityDisabled || port.service.state !== 'running' ? (
          <p role="status">
            {port.capabilityDisabled
              ? '自动化已停用，请在插件设置中启用。'
              : port.service.detail || '后台服务未连接，当前无法确认任务是否会按时执行。'}
          </p>
        ) : null}
        <header className={styles.pageHeader}>
          <div>
            <Timer size={18} strokeWidth={1.75} />
            <h1>自动化</h1>
            {port.tasks.length > 0 ? <span>共 {port.tasks.length} 条</span> : null}
          </div>
          <div className={styles.headerActions}>
            <ActionButton data-automation-templates onClick={templates.open}>
              模板
            </ActionButton>
            {port.tasks.length === 0 ? null : (
              <CollectionSearch
                label="搜索自动化"
                query={query}
                onQuery={setQuery}
                presentation="expandable"
              />
            )}
            {port.tasks.length > 0 ? <NewAutomationButton onClick={beginCreate} /> : null}
          </div>
        </header>
        {port.error ? (
          <p role="alert">
            {port.error}
            <ActionButton onClick={port.onRefresh}>重试</ActionButton>
          </p>
        ) : null}
        {port.actionError ? <p role="alert">{port.actionError}</p> : null}
        {tasks.length === 0 ? (
          <div className={styles.emptyPage}>
            <Timer size={28} strokeWidth={1.5} />
            <h2>{query ? '没有符合条件的结果' : '暂无自动化'}</h2>
            <p>{query ? '请调整搜索条件后重试。' : '设置任务内容和执行时间，按计划自动运行。'}</p>
            {port.tasks.length === 0 ? <NewAutomationButton onClick={beginCreate} /> : null}
          </div>
        ) : (
          <div className={styles.split} data-detail-open={selected !== undefined}>
            <div data-wallpaper-surface className={styles.list}>
              {groups.map((workspaceId) => (
                <details key={workspaceId ?? 'unbound'} open className={styles.ownerGroup}>
                  <summary>
                    <span>
                      {props.editor?.workspaces.find((one) => one.id === workspaceId)?.name ??
                        '未绑定工作区'}
                    </span>
                    <ActionButton
                      emphasis="tool"
                      aria-label="刷新自动化"
                      icon={<RefreshCw size={13} />}
                      disabled={port.onRefresh === undefined}
                      onClick={(event) => {
                        event.preventDefault();
                        port.onRefresh?.();
                      }}
                    />
                  </summary>
                  {tasks
                    .filter((one) => one.workspaceId === workspaceId)
                    .map((one) => (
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
                        {one.executionKind === undefined ? null : (
                          <small className={styles.typeBadge}>脚本</small>
                        )}
                        <span>{one.enabled ? listNextTextOf(one) : '已停用'}</span>
                      </button>
                    ))}
                </details>
              ))}
            </div>
            <div className={styles.detail}>
              <BackButton className={styles.back ?? ''} onClick={() => setSelected(undefined)}>
                返回列表
              </BackButton>
              {detail ?? (
                <div className={styles.empty}>
                  <Timer size={28} strokeWidth={1.5} />
                  <p>新建自动化，设置任务内容和执行时间。</p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <AutomationEditorRoute
        port={port}
        context={
          props.editor === undefined
            ? undefined
            : { ...props.editor, bridge: props.executionBridge }
        }
        unavailable={creating}
        hidden={Boolean(templates.page)}
        onUnavailableClose={() => setCreating(false)}
        onClosed={restoreEditorFocus}
        onChooseTemplate={templates.open}
      />
    </>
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
  models,
  executionBridge,
}: {
  onOpenRun?: PaneProps['onOpenRun'];
  executionBridge?: AutomationControlBridge | undefined;
  task: AutomationTaskView;
  port: AutomationPort;
  workspaces: readonly ListedWorkspace[];
  models: readonly ListedModel[];
}) {
  const [deleting, setDeleting] = useState(false);
  const blocked =
    !task.enabled ||
    port.capabilityDisabled ||
    port.service.state !== 'running' ||
    port.onRunNow === undefined;
  return (
    <article
      data-wallpaper-surface
      className={styles.detailBody}
      data-automation-detail={task.taskId}
    >
      <header className={styles.detailHead}>
        <div>
          <h2 tabIndex={-1}>{task.name}</h2>
          <p>
            {triggerTextOf(task.trigger, task.timeZone)} · {taskExecutionSummary(task, models)}
          </p>
          <p>
            {task.workspaceId === undefined
              ? '未绑定工作区'
              : (workspaces.find((one) => one.id === task.workspaceId)?.name ?? '工作区不可用')}
          </p>
        </div>
        <div className={styles.actions}>
          <ActionButton
            icon={<Play size={12} strokeWidth={2.25} />}
            disabled={blocked || port.runningTaskId !== undefined}
            loading={port.runningTaskId === task.taskId}
            data-automation-run={task.taskId}
            onClick={() => port.onRunNow?.(task.taskId)}
          >
            立即运行
          </ActionButton>
          <ActionButton
            icon={<Pencil size={12} strokeWidth={2} />}
            data-automation-edit={task.taskId}
            disabled={port.onEdit === undefined}
            onClick={() => port.onEdit?.(task.taskId)}
          >
            编辑
          </ActionButton>
          <ActionButton
            icon={
              task.enabled ? (
                <Pause size={12} strokeWidth={2} />
              ) : (
                <Play size={12} strokeWidth={2} />
              )
            }
            data-automation-toggle={task.taskId}
            disabled={port.onSetEnabled === undefined}
            onClick={() => port.onSetEnabled?.(task.taskId, !task.enabled)}
          >
            {task.enabled ? '停用' : '启用'}
          </ActionButton>
          {/* 删除排在操作行末尾：放在运行记录之后时，记录一多就看不到（S-AUTO-01）。 */}
          <ActionButton
            danger
            disabled={port.onDelete === undefined}
            data-automation-delete={task.taskId}
            onClick={() => setDeleting(true)}
          >
            删除
          </ActionButton>
        </div>
      </header>
      <AutomationMissedNote task={task} />
      <p className={styles.scheduleSummary}>
        {executionScopeLabelOf(task.approvedMode, task.networkRead)}
      </p>
      {task.prompt ? <p className={styles.prompt}>{mentionPlainText(task.prompt)}</p> : null}
      <section>
        <h3>最近运行 · {port.runs.filter((one) => one.taskId === task.taskId).length}</h3>
        <RunHistory
          runs={port.runs.filter((one) => one.taskId === task.taskId)}
          onOpen={onOpenRun}
          bridge={executionBridge}
        />
      </section>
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
    return <p role="status">暂无运行记录 · 点击立即运行或等待下次定时触发</p>;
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
              <p>{new Date(run.at).toLocaleString('zh-CN', { hour12: false })}</p>
            </div>
            <span>{runStatusLabelOf(run.status)}</span>
            {isWebhookRunKey(run.windowKey) ? (
              <small data-automation-run-source="webhook">由 Webhook 触发</small>
            ) : null}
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
            {run.detail ? <p>{run.detail}</p> : null}
          </div>
        ))}
    </div>
  );
}

function bindingLabel(kind: AutomationTaskView['bindingKind']): string {
  if (kind === 'persistent') {
    return '持续任务';
  }
  if (kind === 'existing') {
    return '已有任务';
  }
  return '新任务';
}

function taskExecutionSummary(task: AutomationTaskView, models: readonly ListedModel[]): string {
  if (task.executionKind === 'script') {
    return '本机脚本';
  }
  const model =
    task.modelProfileId === undefined
      ? '沿用默认模型'
      : (models.find((one) => one.id === task.modelProfileId)?.displayName ?? '模型不可用');
  return `${model} · ${bindingLabel(task.bindingKind)}`;
}
