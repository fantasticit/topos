import type { SessionPhase } from '@/platform/host/contracts/client-envelope.js';

/**
 * 任务状态的说法。**只有一份**：侧边栏的状态徽标与命令面板的结果行说的是同一件事，
 * 抄两份的下场是同一条任务在两处叫两个名字（`session-time.ts` 同一条理由）。
 *
 * `idle` 不在表上——空闲不画徽标，一屏任务里大多数都是空闲，给它一个标记等于给所有行
 * 加一块噪声。
 */
export const SESSION_PHASE_LABELS: Readonly<Record<Exclude<SessionPhase, 'idle'>, string>> = {
  'needs-input': '待确认',
  error: '失败',
  queued: '排队中',
  running: '进行中',
};
