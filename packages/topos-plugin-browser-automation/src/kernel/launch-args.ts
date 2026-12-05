/**
 * 浏览器的启动参数表。驱动库的默认参数一个都不要，这张表就是全部。
 *
 * 依据是本 change 的探针结论（`research/spike-playwright.md`）：
 * - 保留默认参数时，静默启动会让驱动库一直等「第一个页面」直到超时，而不静默启动必抢焦点；
 * - 不带会话恢复，正常关闭后会话级 Cookie 丢失；
 * - 自动化标志与关沙箱都会让浏览器顶部出现提示条，这里都不带；
 * - 走私有管道，不监听任何调试端口。管道随宿主进程关闭，宿主一死浏览器自己退出。
 *
 * 只在 macOS 实测过；`--silent-launch` 在 Windows 与 Linux 上的表现未经验证。
 */
export interface LaunchArgsInput {
  readonly profileDir: string;
  /** 无界面：只用于「这个程序能不能被驱动」的检测与测试。 */
  readonly headless?: boolean;
}

export function browserLaunchArgs(input: LaunchArgsInput): string[] {
  return [
    `--user-data-dir=${input.profileDir}`,
    '--remote-debugging-pipe',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-crash-restore-bubble',
    '--disable-session-crashed-bubble',
    '--disable-search-engine-choice-screen',
    // 窗口在后台或被遮住时页面照常渲染、定时器照常跑。
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--restore-last-session',
    // 启动时不开窗口，因而不抢焦点；与指定资料子目录配套。
    '--silent-launch',
    '--profile-directory=Default',
    ...(input.headless === true ? ['--headless=new'] : []),
  ];
}
