import { Alert, Button, Dropdown, Select, Spin, Tooltip } from 'antd';
import { PaneTabs } from '@topos/ui/shared/ui/PaneTabs.js';
import { ArrowsClockwise, CaretDown, EnvelopeSimple, Info, Plus } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import type { HostBridge } from '@topos/ui/rpc.js';
import { calendarItems } from '../data/calendar-response.js';
import { localDay, monthItems, type CalendarItem, type StatusFilter } from '../model/calendar.js';
import { CalendarEditor, type WorkspaceChoice } from './CalendarEditor.js';
import { CalendarMonth } from './CalendarMonth.js';
import { CalendarItems } from './CalendarItems.js';
import { CalendarNavigation } from './CalendarNavigation.js';
import { CalendarSync } from './CalendarSync.js';
import styles from './calendar.module.css';
const REMINDER_HELP =
  '应用运行期间检查提醒。退出期间到期的提醒将在下次启动后显示；系统通知需获得系统授权。';
export interface CalendarViewState {
  day: string;
  mode: 'month' | 'list' | 'day';
  filter: StatusFilter;
}
export function CalendarPage({
  bridge,
  workspaces,
  onCompose,
  initialView,
  onViewChange,
}: {
  bridge: HostBridge | undefined;
  workspaces: readonly WorkspaceChoice[];
  onCompose: (text: string) => void;
  initialView?: CalendarViewState | undefined;
  onViewChange?: (view: CalendarViewState) => void;
}) {
  const [day, setDay] = useState(() => initialView?.day ?? localDay(new Date()));
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [mode, setMode] = useState<CalendarViewState['mode']>(initialView?.mode ?? 'month');
  const heading = useRef<HTMLHeadingElement>(null);
  const returning = useRef(false);
  const previousMode = useRef<string | undefined>(undefined);
  const page = useRef<HTMLElement>(null);
  const focusView = useCallback(
    (node: HTMLDivElement | null) => {
      if (
        node === null ||
        node.closest('[role="tabpanel"]')?.getAttribute('aria-hidden') === 'true'
      ) {
        return;
      }
      if (mode === 'day' && previousMode.current !== 'day') {
        node.querySelector<HTMLHeadingElement>('h2')?.focus();
      }
      if (mode === 'month' && returning.current) {
        node.querySelector<HTMLButtonElement>(`[data-day="${day}"]`)?.focus();
        returning.current = false;
      }
      previousMode.current = mode;
    },
    [mode, day],
  );
  const [filter, setFilter] = useState<StatusFilter>(initialView?.filter ?? 'all');
  useEffect(() => {
    onViewChange?.({ day, mode, filter });
  }, [day, mode, filter, onViewChange]);
  const [editing, setEditing] = useState<CalendarItem | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [syncOpen, setSyncOpen] = useState(false);
  const refresh = useCallback(
    async (resetEditor = false) => {
      if (bridge === undefined) {
        return;
      }
      const result = calendarItems(await bridge.call('calendar.list'));
      setItems(result);
      if (resetEditor) {
        setEditing((current) =>
          current == null ? current : result.find((one) => one.id === current.id),
        );
      }
    },
    [bridge],
  );
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        if (bridge === undefined) {
          return;
        }
        const result = calendarItems(await bridge.call('calendar.list'));
        if (active) {
          setItems(result);
        }
      } catch {
        if (active) {
          setError('无法读取日历，请检查服务连接后刷新。');
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [bridge]);
  const reload = async (resetEditor = false) => {
    setLoading(true);
    setError('');
    try {
      await refresh(resetEditor);
    } catch {
      setError('无法读取日历，请检查服务连接后刷新。');
    } finally {
      setLoading(false);
    }
  };
  const mutate = async (action: 'save' | 'remove', input: Record<string, unknown>) => {
    if (bridge === undefined || busy) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await bridge.call(`calendar.${action}`, input);
      setEditing(undefined);
      if (typeof input.date === 'string') {
        setDay(input.date);
      }
      try {
        await refresh();
      } catch {
        setError('操作已保存，但列表未能更新。请刷新日历。');
      }
    } catch {
      setError(
        action === 'remove'
          ? '删除失败，请刷新列表后重试。'
          : '保存失败，请重试；若事项已在其他位置更新，请重新加载。',
      );
    } finally {
      setBusy(false);
    }
  };
  const filtered = useMemo(
    () => items.filter((one) => filter === 'all' || one.status === filter),
    [items, filter],
  );
  const monthly = useMemo(() => monthItems(items, day, filter), [items, day, filter]);
  const visible = mode === 'list' ? monthly : monthly.filter((one) => one.date === day);
  const available = bridge !== undefined;
  const create = () => {
    setError('');
    setEditing(null);
  };
  const compose = (action: 'review' | 'plan') => {
    const requests = {
      review: `请根据我的日历，回顾 ${day.slice(0, 7)} 实际完成的事项，并列出尚未完成的安排。区分计划日期和实际完成时间。`,
      plan: '请根据我的日历，综合截止时间、逾期风险和已有优先级，为后续事项建议执行顺序。调整安排前先向我说明建议。',
    };
    onCompose(requests[action]);
  };
  const actions = (
    <div className={styles.actions ?? ''}>
      <Button
        size="small"
        icon={<EnvelopeSimple size={14} />}
        disabled={!available}
        onClick={() => setSyncOpen(true)}
      >
        Outlook 日历同步
      </Button>
      <Button
        size="small"
        type="primary"
        icon={<Plus size={14} />}
        disabled={!available || busy}
        onClick={create}
      >
        新建事项
      </Button>
      <Tooltip title="刷新日历">
        <Button
          size="small"
          type="text"
          aria-label="刷新日历"
          icon={<ArrowsClockwise size={16} />}
          loading={loading}
          disabled={!available || busy}
          onClick={() => void reload()}
        />
      </Tooltip>
    </div>
  );
  const content = (
    <div ref={focusView} className={styles.tabBody ?? ''}>
      {!available ? (
        <Alert type="warning" showIcon title="日历尚未连接，请等待服务连接恢复。" />
      ) : null}
      {error && editing === undefined ? (
        <Alert
          type="error"
          showIcon
          title={error}
          action={
            <Button size="small" onClick={() => void reload()}>
              刷新
            </Button>
          }
        />
      ) : null}
      <div className={styles.toolbar ?? ''}>
        <CalendarNavigation
          day={day}
          daily={mode === 'day'}
          heading={heading}
          onDay={setDay}
          onBack={() => {
            returning.current = true;
            setMode('month');
          }}
        />
        <div className={styles.filters ?? ''}>
          <Select
            size="small"
            aria-label="完成状态"
            value={filter}
            className={styles.statusSelect ?? ''}
            onChange={setFilter}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'open', label: '未完成' },
              { value: 'done', label: '已完成' },
            ]}
          />
          <Dropdown
            placement="bottomRight"
            trigger={['click']}
            menu={{
              items: [
                { key: 'review', label: '回顾本月', onClick: () => compose('review') },
                { key: 'plan', label: '规划后续', onClick: () => compose('plan') },
              ],
            }}
          >
            <Button
              size="small"
              type="default"
              iconPlacement="end"
              aria-haspopup="menu"
              aria-label="AI 日程助手"
              disabled={!available}
              icon={<CaretDown size={14} />}
            >
              AI 日程助手
            </Button>
          </Dropdown>
        </div>
      </div>
      <Spin spinning={loading} delay={150}>
        <div className={mode === 'month' ? styles.layout : styles.listLayout}>
          {mode === 'month' ? (
            <CalendarMonth
              day={day}
              items={filtered}
              onSelect={setDay}
              onOpen={(date) => {
                setDay(date);
                setMode('day');
              }}
            />
          ) : null}
          {mode !== 'month' ? (
            <section className={styles.monthList} aria-label="事项列表">
              <div className={styles.agendaHeading ?? ''}>
                {mode === 'list' ? <h3>本月事项</h3> : null}
                <span>
                  {visible.length} 项事项 ·{' '}
                  {visible.filter((one) => one.status === 'open' && !one.source?.cancelled).length}{' '}
                  项未完成
                </span>
              </div>
              <CalendarItems
                items={visible}
                monthView={mode === 'day'}
                disabled={!available || busy}
                onEdit={(one) => {
                  setError('');
                  setEditing(one);
                }}
                onChange={mutate}
              />
            </section>
          ) : null}
        </div>
      </Spin>
      <div className={styles.help ?? ''}>
        <Tooltip title={REMINDER_HELP} trigger={['hover', 'focus']}>
          <Button type="text" size="small" icon={<Info size={14} />}>
            提醒说明
          </Button>
        </Tooltip>
      </div>
    </div>
  );
  return (
    <section ref={page} className={styles.page ?? ''} aria-label="个人日历">
      {syncOpen && bridge ? (
        <CalendarSync
          bridge={bridge}
          onClose={() => {
            setSyncOpen(false);
            void reload();
          }}
        />
      ) : null}
      <PaneTabs
        className={styles.tabs ?? ''}
        activeKey={mode}
        onChange={(key) => {
          returning.current = mode === 'day' && key === 'month';
          setMode(key === 'day' || key === 'list' ? key : 'month');
        }}
        renderTabBar={(barProps, TabBar) => (
          <div className={styles.tabBar ?? ''}>
            <TabBar {...barProps} />
            <div className={styles.barActions ?? ''}>{actions}</div>
          </div>
        )}
        destroyOnHidden
        items={[
          { key: 'month', label: '月历', children: content },
          { key: 'day', label: '当日', children: content },
          { key: 'list', label: '事项列表', children: content },
        ]}
      />
      {editing !== undefined ? (
        <CalendarEditor
          key={editing == null ? `new-${day}` : `${editing.id}:${editing.revision}`}
          item={editing}
          day={day}
          workspaces={workspaces}
          busy={busy}
          error={error}
          onSave={(input) => void mutate('save', input)}
          onCancel={() => {
            setEditing(undefined);
            setError('');
          }}
          onReload={() => void reload(true)}
        />
      ) : null}
    </section>
  );
}
