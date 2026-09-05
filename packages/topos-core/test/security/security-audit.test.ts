import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createSecurityAuditStore } from '@/security/security-audit';
import { createLocalDocStore } from '@/store/local/doc-store';
import { createLocalEventStore } from '@/store/local/event-store';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('security/security-audit', () => {
  it('查询前清理过期分片，JSONL保留原文而CSV仅导出摘要', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-security-retention-'));
    roots.push(root);
    const now = Date.parse('2026-09-04T12:00:00.000Z');
    const store = createSecurityAuditStore({
      events: createLocalEventStore({ root: path.join(root, 'events') }),
      docs: createLocalDocStore({ root: path.join(root, 'index') }),
      now: () => now,
      retentionDays: 90,
    });
    const base = {
      id: 'audit-current',
      type: 'approval.requested',
      actionSummary: '调用外部工具',
      targetSummary: 'documents.search',
      resourceKind: 'external-tool',
      rawInput: { token: 'secret-value' },
    } as const;
    await store.append({ ...base, id: 'audit-old', at: Date.parse('2026-05-01T00:00:00Z') });
    await store.append({ ...base, at: now });

    expect((await store.query()).total).toBe(1);
    expect(await store.partitions()).toEqual(['2026-09-04']);
    expect(await store.exportJsonl()).toContain('secret-value');
    expect(await store.exportCsv()).not.toContain('secret-value');
  });

  it('按 UTC 自然日分片保存原始入参，并用同一审计编号连接执行结果', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-security-audit-'));
    roots.push(root);
    const store = createSecurityAuditStore({
      events: createLocalEventStore({ root: path.join(root, 'events') }),
      docs: createLocalDocStore({ root: path.join(root, 'index') }),
      now: () => Date.parse('2026-09-04T12:00:00.000Z'),
    });

    await store.append({
      id: 'audit-1',
      at: Date.parse('2026-09-04T01:00:00.000Z'),
      type: 'approval.requested',
      workspaceId: 'workspace-1',
      sessionId: 'session-1',
      callId: 'call-1',
      toolName: 'Write',
      resourceKind: 'file',
      actionSummary: '写入报告',
      targetSummary: 'C:\\workspace\\report.txt',
      rawInput: { path: 'C:\\workspace\\report.txt', content: 'secret' },
    });
    await store.append({
      id: 'audit-1',
      at: Date.parse('2026-09-04T01:00:01.000Z'),
      type: 'execution.resolved',
      workspaceId: 'workspace-1',
      sessionId: 'session-1',
      callId: 'call-1',
      toolName: 'Write',
      resourceKind: 'file',
      actionSummary: '写入报告',
      targetSummary: 'C:\\workspace\\report.txt',
      execution: { status: 'succeeded' },
    });

    const page = await store.query({ page: 1, pageSize: 50 });

    expect(page.total).toBe(2);
    expect(page.items.map((event) => event.type)).toEqual([
      'execution.resolved',
      'approval.requested',
    ]);
    expect(page.items[1]?.rawInput).toEqual({
      path: 'C:\\workspace\\report.txt',
      content: 'secret',
    });
    expect(await store.partitions()).toEqual(['2026-09-04']);
  });
});
