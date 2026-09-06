/**
 * 「这一轮还没结束」的判据。
 *
 * 守的是一条被踩过的线：`needs-input` 是**还在跑、但在等你**，不是收场。
 * 把它算成不在跑，输入框那个圆钮就从转圈变回箭头——用户看到的是"任务做完了"，
 * 而运行还挂在宿主那儿等应答。
 */
import { describe, expect, it } from 'vitest';

import { runInFlight } from '@/features/conversation/model/run-phase.js';
import { type UiSession } from '@/features/conversation/model/session.js';

const PHASES: readonly UiSession['phase'][] = ['idle', 'running', 'queued', 'needs-input', 'error'];

describe('这一轮还没结束', () => {
  it('等用户作答算在跑，收场与出错才算不在跑', () => {
    expect(PHASES.map((phase) => runInFlight(phase))).toEqual([false, true, true, true, false]);
  });

  it('没有当前会话时不算在跑', () => {
    expect(runInFlight(undefined)).toBe(false);
  });
});
