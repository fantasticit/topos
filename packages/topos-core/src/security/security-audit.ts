import { randomUUID } from 'node:crypto';
import type { DocStore, EventStore } from '../store/types.js';
import {
  type SecurityAuditEvent,
  type SecurityAuditPage,
  type SecurityAuditQuery,
} from '../protocol/security.js';

export { SECURITY_AUDIT_EVENT_TYPES } from '../protocol/security.js';
export type {
  SecurityAuditEvent,
  SecurityAuditEventType,
  SecurityAuditPage,
  SecurityAuditQuery,
} from '../protocol/security.js';

export interface SecurityAuditStore {
  append(event: SecurityAuditEvent): Promise<void>;
  partitions(): Promise<readonly string[]>;
  query(query?: SecurityAuditQuery): Promise<SecurityAuditPage>;
  cleanupExpired(): Promise<void>;
  exportJsonl(query?: SecurityAuditQuery): Promise<string>;
  exportCsv(query?: SecurityAuditQuery): Promise<string>;
  previewPurge(
    fromDay: string,
    toDay: string,
  ): Promise<{ readonly from: string; readonly to: string; readonly records: number }>;
  purgeDays(
    fromDay: string,
    toDay: string,
    expectedRecords?: number,
  ): Promise<{ readonly days: number; readonly records: number }>;
}

export interface SecurityAuditStoreOptions {
  readonly events: EventStore<SecurityAuditEvent>;
  /** 多宿主共享流必须在持有文档锁后重新打开，避免实例内序号缓存过期。 */
  readonly openEvents?: (() => EventStore<SecurityAuditEvent>) | undefined;
  readonly docs: DocStore;
  readonly retentionDays?: number | (() => Promise<number>) | undefined;
  readonly now?: (() => number) | undefined;
}

const PARTITION_PREFIX = 'partitions';
const DAY_MS = 86_400_000;

function dayOf(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

function partitionKey(day: string): string {
  return `${PARTITION_PREFIX}/${day}.json`;
}

function dayFromKey(key: string): string | undefined {
  const matched = /^partitions\/(\d{4}-\d{2}-\d{2})\.json$/u.exec(key);
  return matched?.[1];
}

function matchesQuery(event: SecurityAuditEvent, query: SecurityAuditQuery): boolean {
  if (query.from !== undefined && event.at < query.from) {
    return false;
  }
  if (query.to !== undefined && event.at > query.to) {
    return false;
  }
  for (const field of [
    'workspaceId',
    'sessionId',
    'toolName',
    'resourceKind',
    'decision',
    'decisionSource',
  ] as const) {
    if (query[field] !== undefined && event[field] !== query[field]) {
      return false;
    }
  }
  return true;
}

function csvCell(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvOf(events: readonly SecurityAuditEvent[]): string {
  const columns = [
    'at',
    'id',
    'type',
    'workspaceId',
    'sessionId',
    'runId',
    'toolName',
    'resourceKind',
    'actionSummary',
    'targetSummary',
    'decision',
    'decisionSource',
    'executionStatus',
    'code',
    'exitCode',
    // 新列只往末尾加，已有列的位置不动。
    'action',
  ] as const;
  const rows = events.map((event) =>
    [
      new Date(event.at).toISOString(),
      event.id,
      event.type,
      event.workspaceId,
      event.sessionId,
      event.runId,
      event.toolName,
      event.resourceKind,
      event.actionSummary,
      event.targetSummary,
      event.decision,
      event.decisionSource,
      event.execution?.status,
      event.execution?.code,
      event.execution?.exitCode,
      event.action,
    ]
      .map(csvCell)
      .join(','),
  );
  return [columns.join(','), ...rows].join('\n');
}

async function readPartition(
  events: EventStore<SecurityAuditEvent>,
  day: string,
): Promise<SecurityAuditEvent[]> {
  const found: SecurityAuditEvent[] = [];
  for await (const record of events.read(day)) {
    found.push(record.value);
  }
  return found;
}

export function createSecurityAuditStore(options: SecurityAuditStoreOptions): SecurityAuditStore {
  const exclusive = options.docs.runExclusive?.bind(options.docs);
  if (options.openEvents !== undefined && exclusive === undefined) {
    throw new TypeError('共享安全审计需要支持跨进程互斥的文档存储。');
  }
  const run = <T>(action: (store: SecurityAuditStore) => Promise<T>): Promise<T> => {
    const execute = () =>
      action(
        createAuditOperations({
          ...options,
          events: options.openEvents?.() ?? options.events,
        }),
      );
    return exclusive === undefined ? execute() : exclusive('audit.lock', execute);
  };
  return {
    append: (event) => run((store) => store.append(event)),
    partitions: () => run((store) => store.partitions()),
    query: (query) => run((store) => store.query(query)),
    cleanupExpired: () => run((store) => store.cleanupExpired()),
    exportJsonl: (query) => run((store) => store.exportJsonl(query)),
    exportCsv: (query) => run((store) => store.exportCsv(query)),
    previewPurge: (from, to) => run((store) => store.previewPurge(from, to)),
    purgeDays: (from, to, expected) => run((store) => store.purgeDays(from, to, expected)),
  };
}

function createAuditOperations(options: SecurityAuditStoreOptions): SecurityAuditStore {
  const now = options.now ?? Date.now;
  const retentionDays = options.retentionDays ?? 90;

  const partitions = async (): Promise<readonly string[]> => {
    const keys = await options.docs.list(PARTITION_PREFIX);
    return keys.flatMap((key) => dayFromKey(key) ?? []).sort();
  };

  const cleanupExpired = async (): Promise<void> => {
    if (options.events.drop === undefined) {
      return;
    }
    const retained = typeof retentionDays === 'function' ? await retentionDays() : retentionDays;
    if (!Number.isInteger(retained) || retained <= 0) {
      throw new TypeError('审计保留天数必须是正整数。');
    }
    const cutoff = dayOf(now() - retained * DAY_MS);
    for (const day of await partitions()) {
      if (day >= cutoff) {
        continue;
      }
      await options.events.drop(day);
      await options.docs.delete(partitionKey(day));
    }
  };

  const allOf = async (query: SecurityAuditQuery): Promise<SecurityAuditEvent[]> => {
    await cleanupExpired();
    return (
      await Promise.all((await partitions()).map((day) => readPartition(options.events, day)))
    )
      .flat()
      .filter((event) => matchesQuery(event, query))
      .sort((left, right) => right.at - left.at);
  };

  const noteGovernance = async (
    type: 'audit.exported' | 'audit.cleared',
    actionSummary: string,
  ): Promise<void> => {
    const at = now();
    const event: SecurityAuditEvent = {
      id: randomUUID(),
      at,
      type,
      actionSummary,
    };
    const day = dayOf(at);
    await options.docs.write(partitionKey(day), JSON.stringify({ day }));
    await options.events.append(day, [event]);
  };

  const purgeSelection = createPurgeSelection(options, now, partitions, cleanupExpired);

  return {
    async append(event) {
      const day = dayOf(event.at);
      await options.docs.write(partitionKey(day), JSON.stringify({ day }));
      await options.events.append(day, [event]);
    },
    partitions,
    cleanupExpired,
    query: (query) => queryAudit(allOf, query),
    async exportJsonl(query = {}) {
      const content = (await allOf(query)).map((event) => JSON.stringify(event)).join('\n');
      await noteGovernance('audit.exported', '导出 JSONL 完整安全审计');
      return content;
    },
    async exportCsv(query = {}) {
      const content = csvOf(await allOf(query));
      await noteGovernance('audit.exported', '导出 CSV 安全审计摘要');
      return content;
    },
    async previewPurge(from, to) {
      const { records } = await purgeSelection(from, to);
      return { from, to, records };
    },
    async purgeDays(fromDay, toDay, expectedRecords) {
      if (options.events.drop === undefined) {
        throw new TypeError('当前事件存储不支持清理安全审计分片。');
      }
      const { selected, records } = await purgeSelection(fromDay, toDay);
      if (expectedRecords !== undefined && expectedRecords !== records) {
        throw new TypeError('审计记录数量已变化，请重新预览并确认清理范围。');
      }
      await noteGovernance(
        'audit.cleared',
        `请求清理 ${fromDay} 至 ${toDay} 的 ${records} 条详细安全审计`,
      );
      for (const day of selected) {
        await options.events.drop(day);
        await options.docs.delete(partitionKey(day));
      }
      await noteGovernance(
        'audit.cleared',
        `完成清理 ${fromDay} 至 ${toDay} 的 ${records} 条详细安全审计`,
      );
      return { days: selected.length, records };
    },
  };
}

function createPurgeSelection(
  options: SecurityAuditStoreOptions,
  now: () => number,
  partitions: () => Promise<readonly string[]>,
  cleanupExpired: () => Promise<void>,
) {
  return async (from: string, to: string) => {
    const validDay = (day: string) => {
      const at = Date.parse(`${day}T00:00:00.000Z`);
      return /^\d{4}-\d{2}-\d{2}$/u.test(day) && Number.isFinite(at) && dayOf(at) === day;
    };
    if (!validDay(from) || !validDay(to) || from > to || to >= dayOf(now())) {
      throw new TypeError('只能清理已经结束且真实存在的完整 UTC 日期范围。');
    }
    await cleanupExpired();
    const selected = (await partitions()).filter((day) => day >= from && day <= to);
    const counts = await Promise.all(
      selected.map(async (day) => (await readPartition(options.events, day)).length),
    );
    return { selected, records: counts.reduce((total, count) => total + count, 0) };
  };
}

async function queryAudit(
  allOf: (query: SecurityAuditQuery) => Promise<SecurityAuditEvent[]>,
  query: SecurityAuditQuery = {},
): Promise<SecurityAuditPage> {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 50;
  if (!Number.isInteger(page) || page <= 0 || !Number.isInteger(pageSize) || pageSize <= 0) {
    throw new TypeError('审计分页参数必须是大于零的整数。');
  }
  const all = await allOf(query);
  const offset = (page - 1) * pageSize;
  return { items: all.slice(offset, offset + pageSize), total: all.length, page, pageSize };
}
