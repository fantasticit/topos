import { useEffect, useRef, useState } from 'react';
import { Button, Input, Segmented, Select } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { ListedWorkspace } from '@topos/ui/surface.js';
import type { AutomationControlBridge } from '../data/automation-types.js';
import { newAutomationTaskId, readAutomationTask } from '../data/automation-commands.js';
import styles from './automation-local.module.css';

type Template = { id: string; revision: number; name: string };
type TaskChoice = { taskId: string; name: string; workspaceId?: string | undefined };
interface Props {
  bridge: AutomationControlBridge;
  workspaces: readonly ListedWorkspace[];
  tasks: readonly TaskChoice[];
  onRefresh(): void;
}
function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
function templatesOf(value: unknown): Template[] {
  if (!Array.isArray(value)) {
    throw new Error('模板列表不可用');
  }
  return value.map((item) => {
    const row = record(item);
    const doc = record(row.document);
    const task = record(record(doc.value).value);
    if (
      typeof row.id !== 'string' ||
      typeof doc.revision !== 'number' ||
      typeof task.name !== 'string'
    ) {
      throw new Error('模板内容不可用');
    }
    return { id: row.id.replace(/^template-/, ''), revision: doc.revision, name: task.name };
  });
}
/** 本机配置保持工作区与修订身份；失败保留输入，不将外部事件草稿投射为已连接。 */
export function AutomationLocalConfiguration({ bridge, workspaces, tasks, onRefresh }: Props) {
  const [workspaceId, setWorkspace] = useState(workspaces[0]?.id ?? '');
  const [mode, setMode] = useState('templates');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [events, setEvents] = useState('');
  const [revision, setRevision] = useState(0);
  const [taskId, setTask] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const [reload, setReload] = useState(0);
  const epoch = useRef(0);
  const busy = useRef(false);
  useEffect(() => {
    const version = ++epoch.current;
    let active = true;
    setLoading(true);
    setError(false);
    setSaved(false);
    setTask(undefined);
    setEvents('');
    if (!workspaceId) {
      setLoading(false);
      return;
    }
    void Promise.all([
      bridge.call('automation.template.list', { workspaceId }),
      bridge.call('automation.webhook-draft.read', { workspaceId, id: 'default' }),
    ])
      .then(([list, draft]) => {
        if (!active || epoch.current !== version) {
          return;
        }
        const doc = record(record(draft).document);
        const values = record(record(doc.value).value).events;
        setTemplates(templatesOf(list));
        setEvents(
          Array.isArray(values)
            ? values.filter((one): one is string => typeof one === 'string').join('\n')
            : '',
        );
        setRevision(typeof doc.revision === 'number' ? doc.revision : 0);
      })
      .catch(() => {
        if (active && epoch.current === version) {
          setError(true);
        }
      })
      .finally(() => {
        if (active && epoch.current === version) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [bridge, workspaceId, reload]);
  const run = async (operation: () => Promise<void>) => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    setPending(true);
    setError(false);
    setSaved(false);
    try {
      await operation();
      setSaved(true);
    } catch {
      setError(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  const disabled = loading || pending || !workspaceId;
  return (
    <section className={styles.panel} aria-busy={loading || pending}>
      <header className={styles.header}>
        <h2>本机配置</h2>
        <Select
          aria-label="配置工作区"
          value={workspaceId || null}
          disabled={pending}
          options={workspaces.map((one) => ({ value: one.id, label: one.name }))}
          onChange={(value: string) => setWorkspace(value)}
        />
      </header>
      <Segmented
        aria-label="本机配置类型"
        value={mode}
        options={[
          { value: 'templates', label: '本机模板' },
          { value: 'events', label: '外部事件' },
        ]}
        onChange={setMode}
      />
      {!workspaceId ? <p role="status">请先创建工作区，再配置自动化。</p> : null}
      {loading ? <p role="status">正在读取本机配置…</p> : null}
      {error ? (
        <p role="alert">
          配置未能读取或保存。请保留输入重试；若有其他窗口更新，请重新读取后合并。
          <Button onClick={() => setReload((value) => value + 1)} disabled={pending}>
            重新读取
          </Button>
        </p>
      ) : null}
      {saved ? <p role="status">已保存本机配置。</p> : null}
      {mode === 'events' ? (
        <SettingsGroup
          title="事件筛选草稿"
          description="未连接。仅保存本机筛选条件，不接收外部事件。"
        >
          <SettingsRow title="事件名称" description="每行一个事件名称，最多 50 项。">
            <Input.TextArea
              aria-label="事件名称"
              rows={4}
              value={events}
              disabled={loading || pending}
              onChange={(event) => {
                setEvents(event.target.value);
                setSaved(false);
              }}
            />
          </SettingsRow>
          <Button
            disabled={disabled}
            loading={pending}
            onClick={() =>
              void run(async () => {
                const result = record(
                  await bridge.call('automation.webhook-draft.save', {
                    workspaceId,
                    id: 'default',
                    expectedRevision: revision,
                    enabled: false,
                    events: events
                      .split('\n')
                      .map((one) => one.trim())
                      .filter(Boolean),
                  }),
                );
                if (typeof result.revision !== 'number') {
                  throw new Error('保存回执无效');
                }
                setRevision(result.revision);
              })
            }
          >
            保存筛选草稿
          </Button>
        </SettingsGroup>
      ) : (
        <>
          <SettingsGroup title="保存模板" description="保存当前配置的独立快照，后续修改互不影响。">
            <SettingsRow title="来源自动化">
              <Select
                aria-label="来源自动化"
                value={taskId ?? null}
                disabled={disabled}
                placeholder="选择当前工作区的自动化"
                options={tasks
                  .filter((one) => one.workspaceId === workspaceId)
                  .map((one) => ({ value: one.taskId, label: one.name }))}
                onChange={(value: string) => setTask(value)}
              />
            </SettingsRow>
            <Button
              disabled={disabled || !taskId}
              loading={pending}
              onClick={() =>
                void run(async () => {
                  const task = await readAutomationTask(bridge, taskId!);
                  await bridge.call('automation.template.save', {
                    workspaceId,
                    id: newAutomationTaskId(),
                    expectedRevision: 0,
                    task,
                  });
                  setReload((value) => value + 1);
                })
              }
            >
              保存为本机模板
            </Button>
          </SettingsGroup>
          <SettingsGroup title="本机模板">
            {!loading && templates.length === 0 ? (
              <p role="status">暂无本机模板。选择自动化后保存独立快照。</p>
            ) : null}
            {templates.map((one) => (
              <SettingsRow
                key={one.id}
                title={one.name}
                description="创建的自动化默认停用，确认配置后再启用。"
              >
                <Button
                  disabled={disabled}
                  onClick={() =>
                    void run(async () => {
                      await bridge.call('automation.template.instantiate', {
                        workspaceId,
                        id: one.id,
                        expectedRevision: one.revision,
                        taskId: newAutomationTaskId(),
                      });
                      onRefresh();
                    })
                  }
                >
                  创建自动化
                </Button>
              </SettingsRow>
            ))}
          </SettingsGroup>
        </>
      )}
    </section>
  );
}
