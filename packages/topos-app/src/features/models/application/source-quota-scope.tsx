/**
 * 输入坞内共享的来源额度：模型菜单（Q01 组头）与底部摘要（Q02）读同一份账本，并共享「菜单开没开」
 * 这一格——两处据它互斥，同一数字同一时刻只出现一处。
 *
 * 拉取式，没有定时器：底部摘要出现、模型菜单打开、回合结算后（`busy` 由真变假）各问宿主一次；
 * 同一工作区同一时刻只发一个请求，读取的节流归提供方。账本按连接与工作区记着，输入坞重挂时
 * 先画上一次的结果。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  effectiveQuota,
  type EffectiveQuota,
} from '@topos/ui/features/models/model/source-quota.js';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';
import { sourceQuotaReadingOf } from '@/platform/host/contracts/source-quotas.js';
import {
  EMPTY_LEDGER,
  quotaOf,
  settleQuotaReading,
  type QuotaLedger,
} from '@/features/models/model/source-quota-ledger.js';
import { TaskModelScope, useTaskModelScope } from './task-model-choice.js';

interface QuotaRow {
  readonly owner: string;
  readonly engineId: string;
  readonly sourceId: string;
}

export interface SourceQuotaPort {
  readonly quotaFor: (row: QuotaRow, now: number) => EffectiveQuota | undefined;
  readonly reload: () => void;
  readonly menuOpen: boolean;
  readonly setMenuOpen: (open: boolean) => void;
}

const remembered = new WeakMap<HostBridge, Map<string, QuotaLedger>>();
const inFlight = new WeakMap<HostBridge, Map<string, Promise<QuotaLedger>>>();

function slot<T>(owner: WeakMap<HostBridge, Map<string, T>>, bridge: HostBridge) {
  let entries = owner.get(bridge);
  if (entries === undefined) {
    entries = new Map();
    owner.set(bridge, entries);
  }
  return entries;
}

function readOnce(bridge: HostBridge, workspaceId: string): Promise<QuotaLedger> {
  const pending = slot(inFlight, bridge);
  const existing = pending.get(workspaceId);
  if (existing !== undefined) {
    return existing;
  }
  const request = bridge
    .call('session.engines.quota', { workspaceId })
    .then(sourceQuotaReadingOf, () => undefined)
    .then((reading) => {
      const book = slot(remembered, bridge);
      const next = settleQuotaReading(book.get(workspaceId) ?? EMPTY_LEDGER, reading);
      book.set(workspaceId, next);
      return next;
    })
    .finally(() => pending.delete(workspaceId));
  pending.set(workspaceId, request);
  return request;
}

const Port = createContext<SourceQuotaPort | null>(null);

export function SourceQuotaScope(props: { readonly busy: boolean; readonly children: ReactNode }) {
  const scope = useTaskModelScope();
  const bridge = scope?.bridge;
  const workspaceId = scope?.workspaceId ?? '';
  const recall = () =>
    (bridge === undefined ? undefined : remembered.get(bridge)?.get(workspaceId)) ?? EMPTY_LEDGER;
  const [state, setState] = useState(() => ({ bridge, workspaceId, ledger: recall() }));
  const ledger =
    state.bridge === bridge && state.workspaceId === workspaceId ? state.ledger : recall();
  const [menuOpen, setMenuOpen] = useState(false);
  const reload = useCallback(() => {
    if (bridge === undefined || workspaceId === '') {
      return;
    }
    void readOnce(bridge, workspaceId).then((next) => {
      setState({ bridge, workspaceId, ledger: next });
    });
  }, [bridge, workspaceId]);
  // 回合结算：运行态由真变假时再问一次。
  const wasBusy = useRef(props.busy);
  useEffect(() => {
    if (wasBusy.current && !props.busy) {
      reload();
    }
    wasBusy.current = props.busy;
  }, [props.busy, reload]);
  const port = useMemo<SourceQuotaPort>(
    () => ({
      quotaFor: (row, now) => {
        const snapshot = quotaOf(ledger, row);
        return snapshot === undefined ? undefined : effectiveQuota(snapshot, now);
      },
      reload,
      menuOpen,
      setMenuOpen,
    }),
    [ledger, reload, menuOpen],
  );
  return <Port.Provider value={port}>{props.children}</Port.Provider>;
}

/** 输入坞用：任务模型选择与来源额度两层作用域一起给，额度那层要读选择那层的连接与工作区。 */
export function TaskModelQuotaScope(props: {
  readonly value: Parameters<typeof TaskModelScope>[0]['value'];
  readonly busy: boolean;
  readonly children: ReactNode;
}) {
  return (
    <TaskModelScope value={props.value}>
      <SourceQuotaScope busy={props.busy}>{props.children}</SourceQuotaScope>
    </TaskModelScope>
  );
}

/** 不在输入坞里（设置页等）时为 `null`：模型菜单照旧，不显示额度。 */
export function useSourceQuotaScope(): SourceQuotaPort | null {
  return useContext(Port);
}
