import { ArrowsClockwise, MagnifyingGlass, X } from '@phosphor-icons/react';
import type { SessionReplay } from '@topos/core/observability';
import { Button } from 'antd';
import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from 'react';
import { trajectoryOf, type TrajectoryRecord } from '../../model/trajectory-model.js';
import { filterTrajectory } from '../../model/trajectory-search.js';
import { TrajectoryDetail } from './TrajectoryDetail.js';
import { TrajectoryLedger } from './TrajectoryLedger.js';
import { TrajectoryTimeline } from './TrajectoryTimeline.js';
import styles from './trajectory-pane.module.css';

export interface TrajectoryPaneProps {
  readonly active: boolean;
  readonly codePreview: ComponentType<TrajectoryCodePreviewProps>;
  readonly sessionId: string | null;
  readonly pulse: number;
  readonly load: (sessionId: string) => Promise<SessionReplay>;
  readonly onHeightChange?: ((height: number) => void) | undefined;
}

export interface TrajectoryCodePreviewProps {
  readonly name: string;
  readonly text: string;
}

export function TrajectoryPane({
  active,
  codePreview,
  sessionId,
  pulse,
  load,
  onHeightChange,
}: TrajectoryPaneProps) {
  const [replay, setReplay] = useState<SessionReplay>();
  const [error, setError] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<TrajectoryRecord>();
  const [mode, setMode] = useState<'sequence' | 'duration'>('sequence');
  const [refresh, setRefresh] = useState(0);
  const returnFocus = useRef<HTMLElement | undefined>(undefined);
  const request = useRef(0);
  const pane = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active || sessionId === null) {
      return;
    }
    const current = ++request.current;
    const timer = window.setTimeout(() => {
      void load(sessionId).then(
        (next) => {
          if (request.current === current) {
            setReplay(next);
            setError(false);
          }
        },
        () => {
          if (request.current === current) {
            setError(true);
          }
        },
      );
    }, 80);
    return () => window.clearTimeout(timer);
  }, [active, load, pulse, refresh, sessionId]);

  const model = useMemo(() => (replay === undefined ? undefined : trajectoryOf(replay)), [replay]);
  const deferredQuery = useDeferredValue(query);
  const records = useMemo(
    () => (model === undefined ? [] : filterTrajectory(model.records, deferredQuery)),
    [deferredQuery, model],
  );
  const visibleIds = useMemo(() => new Set(records.map((record) => record.id)), [records]);
  const runs = useMemo(
    () =>
      model?.runs.map((run) => ({
        ...run,
        recordIds: run.recordIds.filter((id) => visibleIds.has(id)),
      })) ?? [],
    [model, visibleIds],
  );

  useLayoutEffect(() => {
    if (onHeightChange === undefined || pane.current === null) {
      return;
    }
    const root = pane.current;
    const toolbar = root.querySelector<HTMLElement>(`.${styles.toolbar}`);
    const timeline = root.querySelector<HTMLElement>(`.${styles.timeline}`);
    const canvas = root.querySelector<HTMLElement>(`.${styles.ledgerCanvas}`);
    const extra = root.querySelector<HTMLElement>(`.${styles.error}`);
    const contentHeight = canvas?.offsetHeight ?? 160;
    onHeightChange(
      (toolbar?.offsetHeight ?? 40) +
        (timeline?.offsetHeight ?? 0) +
        contentHeight +
        (extra?.offsetHeight ?? 0),
    );
  }, [active, error, model, onHeightChange, records, runs]);

  const closeDetail = () => {
    setSelected(undefined);
    window.setTimeout(() => returnFocus.current?.focus(), 0);
  };
  const selectRecord = (record: TrajectoryRecord, node: HTMLElement) => {
    returnFocus.current = node;
    setSelected(record);
  };

  let body;
  if (model === undefined) {
    body = <div className={styles.loading} aria-label="正在读取轨迹" />;
  } else if (model.records.length === 0) {
    body = <div className={styles.empty}>当前会话尚无可展示的运行记录。</div>;
  } else if (records.length === 0 && query.trim() !== '') {
    body = (
      <div className={styles.empty}>
        <span>没有匹配的轨迹记录。</span>
        <Button
          className={styles.actionButton ?? ''}
          icon={<X aria-hidden size={15} />}
          onClick={() => setQuery('')}
          type="text"
        >
          清除搜索
        </Button>
      </div>
    );
  } else {
    body = (
      <TrajectoryLedger
        onSelect={selectRecord}
        records={records}
        runs={runs}
        selectedId={selected?.id}
      />
    );
  }

  if (!active) {
    return null;
  }
  if (sessionId === null) {
    return <div className={styles.empty}>请先选择一条会话，再查看运行轨迹。</div>;
  }
  return (
    <div className={styles.root} data-trajectory-pane="true" ref={pane}>
      <div className={styles.primary}>
        <div className={styles.toolbar}>
          <div className={styles.modeGroup} aria-label="轨迹排列方式">
            <Button
              aria-pressed={mode === 'sequence'}
              className={styles.modeButton ?? ''}
              onClick={() => setMode('sequence')}
              type="text"
            >
              顺序
            </Button>
            <Button
              aria-pressed={mode === 'duration'}
              className={styles.modeButton ?? ''}
              onClick={() => setMode('duration')}
              type="text"
              title="按已记录的发生时间排列；条形长度表示真实耗时"
            >
              时间
            </Button>
          </div>
          <label className={styles.search}>
            <MagnifyingGlass aria-hidden size={16} />
            <input
              aria-label="搜索轨迹"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索记录、工具或状态"
              type="search"
              value={query}
            />
          </label>
        </div>
        {model === undefined ? null : (
          <TrajectoryTimeline
            mode={mode}
            onSelect={selectRecord}
            records={model.records}
            selectedId={selected?.id}
          />
        )}
        {error ? (
          <div className={styles.error} role="alert">
            <span>未能读取最新轨迹，当前显示上一次成功读取的内容。</span>
            <Button
              className={styles.actionButton ?? ''}
              icon={<ArrowsClockwise aria-hidden size={16} />}
              onClick={() => setRefresh((value) => value + 1)}
              type="text"
            >
              重新加载
            </Button>
          </div>
        ) : null}
        {body}
      </div>
      {selected === undefined ? null : (
        <TrajectoryDetail codePreview={codePreview} record={selected} onClose={closeDetail} />
      )}
    </div>
  );
}
