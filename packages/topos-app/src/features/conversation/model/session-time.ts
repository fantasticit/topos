/**
 * 任务列表里那一格时间。
 *
 * **只有一个说法**：侧边栏与命令面板列的是同一批任务，两处各写一份格式化的下场是同一
 * 条任务在两个地方显示成不同的时间——两份实现各自都对，只是不一样，而没有任何东西
 * 会报错（`moment-text.ts` 开头那段裁决，逐字适用于这里）。
 *
 * 与 `timeTextOf` 分工不同：那一位给的是**绝对时刻**（诊断、转录要回答"是不是同一分钟
 * 里连着炸的"），这一位给的是**相对时刻**（任务列表要回答"这条是不是刚才那条"）。
 */
export function relativeSessionTime(value: number, now = Date.now()): string {
  const elapsedMinutes = Math.max(0, Math.floor((now - value) / 60_000));
  if (elapsedMinutes < 1) {
    return '刚刚';
  }
  if (elapsedMinutes < 60) {
    return `${String(elapsedMinutes)} 分钟前`;
  }
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) {
    return `${String(elapsedHours)} 小时前`;
  }
  const elapsedDays = Math.floor(elapsedHours / 24);
  if (elapsedDays < 7) {
    return `${String(elapsedDays)} 天前`;
  }
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(
    new Date(value),
  );
}

/** 悬停时那一句完整时刻。 */
export function sessionDateTime(value: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}
