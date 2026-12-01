import {
  defaultTaskIslandPreferences as defaults,
  taskIslandPreferencesOf,
  type TaskIslandPreferences as Preferences,
} from '@/platform/host/contracts/task-island-preferences.js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { ComponentType } from 'react';
import type { TaskCall } from '../../model/history-actions.js';
type Attention = ComponentType<{
  call: TaskCall;
  workspaceId: string;
  sessionId: string;
  revision: number;
  onOpen(): void;
}>;
import { X, ExternalLink as ArrowSquareOut } from '@topos/ui/icons.js';
import { useStatusWindow } from '@/platform/desktop/desktop-system.js';
import { fileDialogInvoke } from '@/platform/desktop/desktop-system.js';
import type { StatusDisplay } from '@/platform/desktop/desktop-system.js';
import { ActionButton, SettingsGroup, SettingsRow, Switch, SelectField } from '@topos/ui/v6.js';
import { taskCall, taskError, useTaskRuntime } from './TaskRuntime.js';
import styles from './task-pages.module.css';
import {
  advanceIsland,
  type IslandNotice,
} from '@/features/conversation/model/task-island-state.js';

interface Item {
  workspaceId: string;
  sessionId: string;
  title?: string;
  phase: string;
  state: string;
  statusRevision: number;
}
interface Snapshot {
  epoch: string;
  revision: number;
  connected: boolean;
  incompleteWorkspaceIds: string[];
  items: Item[];
}
interface IslandState {
  disconnected: boolean;
  canRetry: boolean;
  attention?: Attention | undefined;
  displays: readonly StatusDisplay[];
  preferences: Preferences;
  snapshot: Snapshot | undefined;
  error: string;
  notices: readonly IslandNotice<Item>[];
  save(value: Preferences): Promise<void>;
  retry(): void;
}
const Context = createContext<IslandState>({
  disconnected: true,
  canRetry: false,
  displays: [],
  preferences: defaults,
  snapshot: undefined,
  error: '',
  notices: [],
  save: async () => undefined,
  retry: () => undefined,
});
const LABELS: Record<string, string> = {
  running: '正在执行',
  queued: '等待执行',
  'needs-input': '等待您的确认',
  completed: '已完成',
  failed: '执行失败',
  stopped: '已停止',
  idle: '暂无运行',
};

export function TaskIslandProvider({
  children,
  attention,
  onReconnect,
}: {
  children: ReactNode;
  attention?: Attention;
  onReconnect?: (() => void) | undefined;
}) {
  const runtime = useTaskRuntime();
  const bridge = runtime.bridge;
  const [preferences, setPreferences] = useState<Preferences>(defaults);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState('');
  const [preferenceError, setPreferenceError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [notices, setNotices] = useState<IslandNotice<Item>[]>([]);
  const last = useRef<Snapshot | undefined>(undefined);
  const { displays } = useStatusWindow(preferences, refresh, runtime.open, setPreferenceError);
  useEffect(() => {
    let active = true;
    setPreferenceError('');
    if (bridge === undefined) {
      setPreferences(defaults);
      setSnapshot(undefined);
      setNotices([]);
      last.current = undefined;
      setError('后台服务尚未连接，正在等待连接恢复。');
      return;
    }
    void bridge
      .call('task-island.preferences.get')
      .then(taskIslandPreferencesOf)
      .then(
        (value) => {
          if (active) {
            setPreferences(value);
          }
        },
        (reason) => {
          if (active) {
            setPreferenceError(taskError(reason));
          }
        },
      );
    return () => {
      active = false;
    };
  }, [bridge, refresh]);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      try {
        if (bridge === undefined) {
          return;
        }
        const next = (await bridge.call('task-status.snapshot')) as Snapshot;
        if (!active) {
          return;
        }
        if (last.current?.epoch === next.epoch && last.current.revision > next.revision) {
          return;
        }
        const before = last.current?.epoch === next.epoch ? last.current.items : undefined;
        setNotices((current) =>
          advanceIsland(before, next.items, before === undefined ? [] : current, Date.now()),
        );
        last.current = next;
        setSnapshot(next);
        setError('');
      } catch (reason) {
        if (active) {
          setError(taskError(reason));
          setSnapshot(undefined);
          setNotices([]);
          last.current = undefined;
        }
      } finally {
        if (active) {
          timer = setTimeout(() => void update(), 1500);
        }
      }
    };
    if (bridge !== undefined) {
      void update();
    }
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [bridge, refresh]);
  useEffect(() => {
    const expiry = notices
      .flatMap((notice) => (notice.expiresAt === undefined ? [] : [notice.expiresAt]))
      .sort((a, b) => a - b)[0];
    if (expiry === undefined) {
      return;
    }
    const timer = setTimeout(
      () =>
        setNotices((current) =>
          current.filter(
            (notice) => notice.expiresAt === undefined || notice.expiresAt > Date.now(),
          ),
        ),
      Math.max(0, expiry - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [notices]);
  const save = async (value: Preferences) => {
    const next = taskIslandPreferencesOf(
      await taskCall(runtime, 'task-island.preferences.set', {
        ...value,
      }),
    );
    setPreferences(next);
    setPreferenceError('');
  };
  return (
    <Context.Provider
      value={{
        attention,
        disconnected: bridge === undefined,
        canRetry: bridge !== undefined || onReconnect !== undefined,
        displays,
        preferences,
        snapshot,
        notices,
        error: preferenceError || error,
        save,
        retry: () => {
          if (bridge === undefined) {
            onReconnect?.();
          } else {
            setRefresh((value) => value + 1);
          }
        },
      }}
    >
      {children}
      <TaskIsland />
    </Context.Provider>
  );
}
export function useTaskIslandEnabled(): boolean {
  return useContext(Context).preferences.enabled;
}
export function TaskIslandSettings() {
  const island = useContext(Context);
  const [error, setError] = useState('');
  const save = (value: Preferences) => {
    setError('');
    void island.save(value).catch((reason) => setError(taskError(reason)));
  };
  const active =
    island.snapshot?.items.filter((item) =>
      ['running', 'queued', 'needs-input'].includes(item.state),
    ) ?? [];
  return (
    <div className={styles.page}>
      <SettingsGroup title="显示" description="集中查看任务状态并返回原任务处理确认。">
        <SettingsRow
          title="显示状态浮窗"
          description="桌面端使用独立置顶窗口，不打断当前操作；后台通知沿用通知偏好。"
        >
          <Switch
            aria-label="显示状态浮窗"
            checked={island.preferences.enabled}
            onChange={(enabled) => save({ ...island.preferences, enabled })}
          />
        </SettingsRow>
        <SettingsRow title="位置" description="浮窗保持在所选显示器的可用区域内。">
          <SelectField
            label="浮窗位置"
            value={island.preferences.position}
            onChange={(event) =>
              save({
                ...island.preferences,
                position: event.target.value as Preferences['position'],
              })
            }
          >
            <option value="top">屏幕顶部</option>
            <option value="bottom-right">屏幕右下角</option>
          </SelectField>
        </SettingsRow>
        {fileDialogInvoke(window) ? (
          <SettingsRow title="显示器" description="显示器断开后使用主窗口所在显示器。">
            <SelectField
              label="浮窗显示器"
              value={island.preferences.display === 'main' ? 'main' : island.preferences.display.id}
              onChange={(event) =>
                save({
                  ...island.preferences,
                  display: event.target.value === 'main' ? 'main' : { id: event.target.value },
                })
              }
            >
              <option value="main">跟随主窗口</option>
              {island.displays.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </SelectField>
          </SettingsRow>
        ) : null}
      </SettingsGroup>
      {error || island.error ? (
        <div className={styles.error} role="alert">
          {error || island.error}
          {island.canRetry ? (
            <ActionButton onClick={island.retry}>
              {island.disconnected ? '重新连接' : '重新读取'}
            </ActionButton>
          ) : null}
        </div>
      ) : null}
      {island.snapshot === undefined && !island.error ? (
        <p role="status">正在读取任务状态…</p>
      ) : null}
      {island.snapshot !== undefined && active.length === 0 ? (
        <p className={styles.notice}>当前没有正在执行或等待确认的任务。</p>
      ) : null}
      {island.snapshot?.incompleteWorkspaceIds.length ? (
        <p role="status">部分工作区无法读取。请恢复工作区访问后重试。</p>
      ) : null}
      {active.length > 0 ? <TaskStatusList items={active} /> : null}
    </div>
  );
}
function TaskStatusList({
  items,
  approvals = false,
}: {
  items: readonly Item[];
  approvals?: boolean;
}) {
  const TaskAttention = useContext(Context).attention;
  const runtime = useTaskRuntime();
  const bridge = runtime.bridge;
  const call = useCallback(
    (method: string, params?: Record<string, unknown>) =>
      bridge ? bridge.call(method, params) : Promise.reject(new Error('后台服务未连接。')),
    [bridge],
  );
  return (
    <ul className={styles.items}>
      {items.map((item) => (
        <li className={styles.item} key={`${item.workspaceId}:${item.sessionId}`}>
          <span>
            <strong>{item.title ?? '未命名任务'}</strong>
            <small>
              {LABELS[item.state] ?? '状态暂不可用'} ·{' '}
              {runtime.workspaces.find((one) => one.id === item.workspaceId)?.name ?? '其他工作区'}
            </small>
          </span>
          <ActionButton
            emphasis={item.state === 'needs-input' ? 'primary' : 'tool'}
            onClick={() => runtime.open(item.workspaceId, item.sessionId)}
            icon={<ArrowSquareOut />}
          >
            {item.state === 'needs-input' ? '处理' : '查看'}
          </ActionButton>
          {TaskAttention && approvals && item.state === 'needs-input' ? (
            <TaskAttention
              key={`${item.sessionId}:${item.statusRevision}`}
              call={call}
              workspaceId={item.workspaceId}
              sessionId={item.sessionId}
              revision={item.statusRevision}
              onOpen={() => runtime.open(item.workspaceId, item.sessionId)}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
function TaskIsland() {
  const island = useContext(Context);
  const [dismissed, setDismissed] = useState('');
  const items = island.notices.map((notice) => notice.item);
  const identity = items
    .map((item) => `${item.workspaceId}:${item.sessionId}:${item.statusRevision}`)
    .join('|');
  if (
    fileDialogInvoke(window) ||
    !island.preferences.enabled ||
    items.length === 0 ||
    dismissed === identity
  ) {
    return null;
  }
  return (
    <aside
      aria-label="任务状态"
      className={styles.floating}
      data-position={island.preferences.position}
    >
      <header>
        <strong>任务状态</strong>
        <ActionButton
          emphasis="icon"
          aria-label="关闭当前状态浮窗"
          icon={<X />}
          onClick={() => setDismissed(identity)}
        />
      </header>
      <TaskStatusList items={items} />
    </aside>
  );
}

/** 独立窗口消费统一投影，仅完整的单次只读请求允许就地确认。 */
export function TaskIslandWindowContents() {
  const island = useContext(Context);
  return (
    <section className={styles.nativeWindow} aria-label="任务状态">
      <header>
        <strong>任务状态</strong>
        {island.error && island.canRetry ? (
          <ActionButton onClick={island.retry}>
            {island.disconnected ? '重新连接' : '重新读取'}
          </ActionButton>
        ) : null}
      </header>
      {island.error ? <p role="alert">{island.error}</p> : null}
      {island.snapshot === undefined && !island.error ? (
        <p role="status">正在读取任务状态…</p>
      ) : null}
      {island.snapshot && island.notices.length === 0 ? (
        <p>启动任务后，可在此查看执行进度、排队和待确认事项；点击任务可返回对话处理。</p>
      ) : null}
      {island.snapshot?.incompleteWorkspaceIds.length ? (
        <p role="status">部分工作区暂不可读取。</p>
      ) : null}
      <TaskStatusList items={island.notices.map((notice) => notice.item)} approvals />
    </section>
  );
}
