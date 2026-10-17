/**
 * 预批准的称呼由授予它的一方命名：core 不替任何调用方起名字。
 *
 * - 调用方给了 `label`：拒绝文本与放行文本都用它，放行文本写进事件，日志可重建；
 * - 没给：用中性缺省称呼，文本里不出现任何调用方才知道的名字。
 */
import { describe, expect, it } from 'vitest';

import {
  applyPreapproval,
  createApprovalGate,
  DEFAULT_PREAPPROVAL_LABEL,
  parseUnattendedPreapproval,
} from '@/security/approval';
import type { Countdown, TimeoutSeam } from '@/security/deadline';
import type { BoundaryViolation } from '@/security/types';

const NEVER: TimeoutSeam = (): Countdown => ({
  expired: new Promise<void>(() => {}),
  cancel: () => {},
});

const VIOLATION: BoundaryViolation = {
  kind: 'path.outside',
  path: '/outside/notes.md',
  workspaceRoot: '/ws',
  access: 'write',
};

async function preapprovedTexts(raw: Record<string, unknown>): Promise<string> {
  const gate = createApprovalGate({ guard: () => VIOLATION, timer: NEVER });
  const outcome = await gate.authorize({ callId: 'c1', toolName: 'Write', input: {} });
  const settled = applyPreapproval(outcome, parseUnattendedPreapproval(raw));
  expect(settled.cause).toBe('preapproved');
  return `${settled.userText}\n${settled.modelText}`;
}

function rejectionOf(raw: unknown): string {
  try {
    parseUnattendedPreapproval(raw);
  } catch (error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
  return '';
}

describe('预批准的称呼', () => {
  const BASE = { approvedMode: 'workspace-write', allowedViolations: ['path.outside'] };

  it('调用方命名了就用它的称呼', async () => {
    expect(await preapprovedTexts({ ...BASE, label: '甲方权限' })).toContain('「甲方权限」');
    expect(rejectionOf({ approvedMode: 'danger-full-access', label: '甲方权限' })).toContain(
      '「甲方权限」',
    );
  });

  it('没命名就用中性缺省称呼', async () => {
    expect(await preapprovedTexts(BASE)).toContain(`「${DEFAULT_PREAPPROVAL_LABEL}」`);
    expect(rejectionOf({ approvedMode: 'danger-full-access' })).toContain(
      `「${DEFAULT_PREAPPROVAL_LABEL}」`,
    );
  });

  it('空白称呼按没命名处理', async () => {
    expect(await preapprovedTexts({ ...BASE, label: '  ' })).toContain(
      `「${DEFAULT_PREAPPROVAL_LABEL}」`,
    );
  });
});
