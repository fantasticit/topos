import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { SecurityAuditEvent } from '@topos/core/protocol';
import { SecurityAuditList } from '@/features/security/ui/SecurityAuditList';

afterEach(cleanup);

it('只呈现事件实际携带的审批结论与执行结果，点击交回完整原始记录', () => {
  const base = { at: Date.now(), actionSummary: '操作', targetSummary: '/workspace/report.md' };
  const items: SecurityAuditEvent[] = [
    { ...base, id: 'request', type: 'approval.requested' },
    { ...base, id: 'execution', type: 'execution.resolved', execution: { status: 'failed' } },
    { ...base, id: 'unavailable', type: 'approval.resolved', decision: 'unavailable' },
    { ...base, id: 'approved', type: 'approval.resolved', decision: 'approved' },
  ];
  const onOpen = vi.fn();
  const { container } = render(<SecurityAuditList items={items} onOpen={onOpen} />);
  for (const item of items) {
    const row = container.querySelector(`[data-audit-event="${item.id}"]`)!;
    expect(row.querySelector('[data-audit-decision]')?.getAttribute('data-audit-decision')).toBe(
      item.decision,
    );
    expect(row.querySelector('[data-audit-execution]')?.getAttribute('data-audit-execution')).toBe(
      item.execution?.status,
    );
    fireEvent.click(row);
    expect(onOpen).toHaveBeenLastCalledWith(item);
  }
});
