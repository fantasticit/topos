import { sessionPresentationOf } from '@/platform/host/contracts/session-presentation.js';
import { TaskUiError } from '../../model/task-error.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { t } from '@/shared/i18n/locale.js';
import { Button, DatePicker, Select } from 'antd';
import { Check, RotateCcw, Clock } from '@topos/ui/icons.js';
import { useEffect, useState } from 'react';
import { SidebarSessionRow } from '../SidebarSessionRow.js';
import { useTaskRequest } from './task-session-context.js';
import { useTaskManagement } from './task-management-context.js';
import { useTaskResource } from './use-task-resource.js';
import type { TaskRef } from '../../model/history-actions.js';
import type { UiSession } from '../../model/session.js';
import styles from './task-management.module.css';
interface Attention {
  sourcePresentation?: unknown;
  ref: TaskRef;
  title?: string;
  activityRevision: number;
  activityAt?: number;
  running: boolean;
  error: boolean;
  needsResponse: boolean;
  section: string;
  tagIds: string[];
  snooze: { kind: string; at?: string } | null;
}
export function TaskSidebar({ collapsed = false }: { collapsed?: boolean }) {
  const management = useTaskManagement();
  const { session, runtime, call } = useTaskRequest();
  const resource = useTaskResource<{ items: Attention[]; incompleteWorkspaceIds: string[] }>(
    'task.attention.snapshot',
    {},
    'connection',
  );
  const [snooze, setSnooze] = useState<Attention>();
  const reload = resource.load;
  const setFacts = management?.setFacts;
  useEffect(() => {
    setFacts?.(resource.value?.items ?? []);
  }, [resource.value, setFacts]);
  useEffect(
    () =>
      runtime.bridge?.subscribe((event) => {
        if (event.type === 'catalog' || event.type === 'status') {
          void reload();
        }
      }),
    [runtime.bridge, reload],
  );
  if (!management || collapsed) {
    return null;
  }
  if (management.mode === 'list') {
    return resource.error ? (
      <p className={styles.notice} role="alert">
        {resource.error}
        <Button type="text" onClick={() => void resource.load()}>
          重试
        </Button>
      </p>
    ) : null;
  }
  const fields = management.view.value?.value?.fields ?? ['time'];
  const view = management.view.value?.value;
  const items = (resource.value?.items ?? [])
    .filter((item) => management.mode === 'inbox' || item.section !== 'archived')
    .filter(
      (item) =>
        !view?.filters.tagIds.length || view.filters.tagIds.some((id) => item.tagIds.includes(id)),
    );
  const sessionOf = (item: Attention): UiSession => {
    const base: UiSession = session?.sessions.find(
      (row) => row.sessionId === item.ref.sessionId && row.workspaceId === item.ref.workspaceId,
    ) ?? { ...item.ref, pendingRequests: [], phase: 'idle' as const };
    const presentation = sessionPresentationOf(item.sourcePresentation) ?? base.presentation;
    return {
      ...base,
      ...(presentation === undefined ? {} : { presentation }),
      preview: item.title || t('未命名任务'),
      phase: attentionPhase(item),
    };
  };
  const group = (item: Attention) => {
    if (management.mode === 'inbox') {
      return item.section;
    }
    if (view?.groupBy === 'none') {
      return t('任务');
    }
    if (view?.groupBy === 'state') {
      if (item.running) {
        return t('进行中');
      }
      return item.needsResponse ? t('待确认') : t('待处理');
    }
    if (view?.groupBy === 'date') {
      const at = sessionOf(item).createdAt;
      return at === undefined
        ? t('未记录日期')
        : new Intl.DateTimeFormat(document.documentElement.lang || 'zh-CN').format(at);
    }
    return (
      runtime.workspaces.find((workspace) => workspace.id === item.ref.workspaceId)?.name ||
      t('工作区')
    );
  };
  const ordered = [...items].sort((a, b) => {
    if (a.section === 'snoozed' && b.section === 'snoozed') {
      return (
        (a.snooze?.at ? Date.parse(a.snooze.at) : Infinity) -
        (b.snooze?.at ? Date.parse(b.snooze.at) : Infinity)
      );
    }
    return view?.sortBy === 'created'
      ? (sessionOf(b).createdAt ?? 0) - (sessionOf(a).createdAt ?? 0)
      : (b.activityAt ?? 0) - (a.activityAt ?? 0);
  });
  const groups =
    management.mode === 'inbox'
      ? ['attention', 'working', 'snoozed', 'archived']
      : [...new Set(ordered.map(group))];
  const labels: Record<string, string> = {
    attention: t('待处理'),
    working: t('进行中'),
    snoozed: t('稍后处理'),
    archived: t('已处理'),
  };
  return (
    <section
      className={styles.sidebar}
      aria-label={t('任务列表')}
      data-task-view-style={view?.style ?? 'list'}
      data-show-task-time={fields.includes('time')}
      data-show-task-state={fields.includes('state')}
    >
      {management.revealNotice ? <p role="alert">{management.revealNotice}</p> : null}
      {resource.error ? (
        <p role="alert">
          {resource.error}
          <Button onClick={() => void resource.load()}>{t('重试')}</Button>
        </p>
      ) : null}
      {resource.busy && !resource.value ? <p role="status">正在读取任务……</p> : null}
      {groups
        .filter((key) => key === 'attention' || ordered.some((item) => group(item) === key))
        .map((key) => (
          <section key={key}>
            <h2>
              {labels[key] ?? key}
              <span>{ordered.filter((item) => group(item) === key).length}</span>
            </h2>
            {ordered
              .filter((item) => group(item) === key)
              .map((item) => (
                <div
                  key={`${item.ref.workspaceId}/${item.ref.sessionId}`}
                  className={styles.taskItem}
                >
                  <SidebarSessionRow
                    session={sessionOf(item)}
                    time={item.activityAt}
                    current={
                      session?.ref.sessionId === item.ref.sessionId &&
                      session.ref.workspaceId === item.ref.workspaceId
                    }
                    onSelect={() => runtime.open(item.ref.workspaceId, item.ref.sessionId)}
                    actions={
                      <span
                        data-session-actions
                        className={styles.inboxActions}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <Button
                          type="text"
                          size="small"
                          icon={<Clock size={14} />}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSnooze(item);
                          }}
                          aria-label="稍后处理"
                          title="稍后处理"
                        />
                        {item.section === 'snoozed' ? (
                          <Button
                            type="text"
                            size="small"
                            onClick={() =>
                              void resource.execute(() => call('task.inbox.wake', { ...item.ref }))
                            }
                            aria-label="提前取回"
                            title="提前取回"
                            icon={<RotateCcw size={14} />}
                          />
                        ) : null}
                        {item.section !== 'snoozed' && item.section !== 'archived' ? (
                          <Button
                            type="text"
                            size="small"
                            disabled={resource.busy}
                            onClick={() =>
                              void resource.execute(() =>
                                call('task.inbox.complete', { ...item.ref }),
                              )
                            }
                            aria-label="完成"
                            title="完成"
                            icon={<Check size={14} />}
                          />
                        ) : null}
                      </span>
                    }
                  />
                  {fields.includes('workspace') ? (
                    <small className={styles.notice}>
                      {runtime.workspaces.find((workspace) => workspace.id === item.ref.workspaceId)
                        ?.name ?? t('工作区')}
                    </small>
                  ) : null}
                  {fields.includes('model') ? (
                    <small className={styles.notice}>{t('模型信息未提供')}</small>
                  ) : null}
                  {item.snooze?.at ? (
                    <small className={styles.notice}>
                      {new Date(item.snooze.at).toLocaleString()} 唤回
                    </small>
                  ) : null}
                </div>
              ))}
          </section>
        ))}
      {!resource.busy && !items.length ? (
        <div className={styles.notice}>
          <p>收件箱已清空。可通过顶部清单按钮返回全部任务。</p>
        </div>
      ) : null}
      {resource.value?.incompleteWorkspaceIds.length ? (
        <p className={styles.notice}>部分工作区未能读取，请重试。</p>
      ) : null}
      {snooze ? (
        <SnoozeContent
          item={snooze}
          onClose={() => setSnooze(undefined)}
          onSaved={() => void resource.load()}
        />
      ) : null}
    </section>
  );
}
function SnoozeContent(props: { item: Attention; onClose(): void; onSaved(): void }) {
  const { call } = useTaskRequest();
  const resource = useTaskResource<{ revision: number }>('task.organize.get', {
    ...props.item.ref,
  });
  const [kind, setKind] = useState('tomorrow');
  const [now] = useState(() => Date.now());
  const [custom, setCustom] = useState<number>();
  const save = async () => {
    let at = custom;
    if (kind === 'today') {
      at = now + 3 * 60 * 60 * 1000;
    }
    if (kind === 'tomorrow') {
      const date = new Date(now);
      date.setDate(date.getDate() + 1);
      date.setHours(9, 0, 0, 0);
      at = date.getTime();
    }
    if (
      kind !== 'indefinite' &&
      (at === undefined || at <= Date.now() || at > now + 366 * 24 * 60 * 60 * 1000)
    ) {
      throw new TaskUiError('请选择未来一年内的唤回时间。');
    }
    await call('task.organize.patch', {
      ...props.item.ref,
      expectedRevision: resource.value!.revision,
      patch: {
        snooze:
          kind === 'indefinite'
            ? { kind: 'indefinite' }
            : {
                kind: 'until',
                at: new Date(at!).toISOString(),
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              },
      },
    });
    props.onSaved();
    props.onClose();
  };
  return (
    <AppModal open title={t('稍后处理')} width={360} footer={null} onCancel={props.onClose}>
      <div className={styles.stack}>
        <Select
          aria-label={t('延期安排')}
          value={kind}
          onChange={setKind}
          options={[
            { value: 'today', label: t('三小时后') },
            { value: 'tomorrow', label: t('明天上午 09:00') },
            { value: 'indefinite', label: t('暂不安排时间') },
            { value: 'custom', label: t('自定义时间') },
          ]}
        />
        {kind === 'custom' ? (
          <DatePicker
            showTime
            aria-label={t('唤回时间')}
            onChange={(value) => setCustom(value?.valueOf())}
          />
        ) : null}
        {resource.error ? <p role="alert">{resource.error}</p> : null}
        <Button
          type="primary"
          disabled={!resource.value || resource.busy}
          onClick={() => void resource.execute(save)}
        >
          确认延期
        </Button>
        <Button onClick={props.onClose}>{t('取消')}</Button>
      </div>
    </AppModal>
  );
}

function attentionPhase(item: Attention): UiSession['phase'] {
  if (item.needsResponse) {
    return 'needs-input';
  }
  if (item.running) {
    return 'running';
  }
  return item.error ? 'error' : 'idle';
}
