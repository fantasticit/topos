/**
 * Automation 读取 daemon 心跳时采用的 pid 存活判据。
 *
 * `EPERM` 说明进程存在、只是当前用户无权发信号，因此仍算存活；非正整数不交给
 * `process.kill`，避免 POSIX 把 0 或负数解释为进程组。
 */
export function isAutomationProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
