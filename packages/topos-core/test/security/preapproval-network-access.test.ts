/**
 * **预批准的「只读网络取用」那一格**（openspec「按任务放开只读网络取用」design §1.2）。
 *
 * 缺这一格即 `'none'`——旧调用方一个字都不用改，而且缺省的方向是收紧；
 * `'none'` / `'read'` 原样；其它任何值整份拒，一次手滑既不能悄悄降级也不能悄悄升级。
 */
import { describe, expect, it } from 'vitest';

import { isPreapprovalError, parseUnattendedPreapproval } from '@/security/approval';

const BASE = { approvedMode: 'read-only', allowedViolations: [] } as const;

function catchError(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

describe('预批准的只读网络取用维度', () => {
  it('缺这一格解析为 none：旧调用方不传也是收紧的那一侧', () => {
    expect(parseUnattendedPreapproval(BASE).networkAccess).toBe('none');
  });

  it('none 与 read 原样解析', () => {
    expect(parseUnattendedPreapproval({ ...BASE, networkAccess: 'none' }).networkAccess).toBe(
      'none',
    );
    expect(parseUnattendedPreapproval({ ...BASE, networkAccess: 'read' }).networkAccess).toBe(
      'read',
    );
  });

  it.each([true, 'READ', null, 'write', 1])(
    '非法取值 %j 整份拒，码为 MALFORMED_PREAPPROVAL',
    (value) => {
      const error = catchError(() => parseUnattendedPreapproval({ ...BASE, networkAccess: value }));

      expect(isPreapprovalError(error, 'MALFORMED_PREAPPROVAL')).toBe(true);
    },
  );
});
