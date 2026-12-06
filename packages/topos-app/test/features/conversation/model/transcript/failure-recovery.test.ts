/**
 * U01：失败类别与出处 → 失败块给出的下一步。判据只有类别与出处，不认具体来源。
 */
import { describe, expect, it } from 'vitest';
import { failureRecoveryOf } from '@/features/conversation/model/transcript/failure-recovery.js';
import { noticeFields } from '@/features/conversation/model/transcript/notice-fields.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const origin = { sourceKey: 'src-a', sourceTitle: '来源甲', model: 'm-1' };

function failed(error: Record<string, unknown>): GuiRow {
  return {
    id: 'e1',
    kind: 'notice',
    frozen: true,
    seq: 1,
    ...noticeFields({ type: 'run.finished', status: 'error', error }),
  };
}

describe('失败块的下一步', () => {
  it.each([
    ['auth', 'auth', ['edit-key', 'pick-model']],
    ['quota-exhausted', 'quota', ['pick-model', 'model-settings']],
    ['rate-limit', 'rate-limit', ['retry', 'pick-model']],
    ['network', 'network', ['retry', 'model-settings']],
    ['not-found', 'not-found', ['pick-model', 'model-settings']],
    ['overloaded', 'other', ['retry']],
  ])('类别 %s → %s，主次动作按初稿', (category, kind, actions) => {
    const recovery = failureRecoveryOf(failed({ code: 'X', message: 'raw', category, origin }));
    expect(recovery.kind).toBe(kind);
    expect(recovery.actions).toEqual(actions);
  });

  it('额度用尽不给「重试」：自动重试不会成功', () => {
    const recovery = failureRecoveryOf(
      failed({ code: 'X', message: 'raw', category: 'quota-exhausted', origin }),
    );
    expect(recovery.actions).not.toContain('retry');
  });

  it('缺出处时一律按未归类处理（不编来源名），只给重试', () => {
    const recovery = failureRecoveryOf(failed({ code: 'X', message: 'raw', category: 'auth' }));
    expect(recovery.kind).toBe('other');
    expect(recovery.sourceKey).toBeUndefined();
    expect(recovery.rawLabel).toBeUndefined();
  });

  it('出处半份（缺来源名）不被当成出处', () => {
    const row = failed({ code: 'X', message: 'raw', category: 'auth', origin: { sourceKey: 'k' } });
    expect(row.failure?.origin).toBeUndefined();
    expect(failureRecoveryOf(row).kind).toBe('other');
  });

  it('模型不存在却没有模型名时退回未归类', () => {
    const recovery = failureRecoveryOf(
      failed({
        code: 'X',
        message: 'raw',
        category: 'not-found',
        origin: { ...origin, model: undefined },
      }),
    );
    expect(recovery.kind).toBe('other');
  });

  it('模型组耗尽：列出依次尝试过的来源，给重试与选择其他模型', () => {
    const tried = [
      { sourceTitle: '来源甲', reason: '密钥无效' },
      { sourceTitle: '来源乙', reason: '请求受限' },
    ];
    const recovery = failureRecoveryOf(
      failed({
        code: 'X',
        message: 'raw',
        category: 'rate-limit',
        origin: { ...origin, group: { title: '日常', tried } },
      }),
    );
    expect(recovery.kind).toBe('group-exhausted');
    expect(recovery.tried).toEqual(tried);
    expect(recovery.actions).toEqual(['retry', 'pick-model']);
  });

  it('error 事件与 run.finished 一样带出失败事实（重放走的是 error 事件）', () => {
    const fields = noticeFields({
      type: 'error',
      error: { code: 'X', message: 'raw', category: 'auth', attempts: 1, origin },
    });
    expect(fields.failure).toEqual({ category: 'auth', attempts: 1, origin });
  });
});
