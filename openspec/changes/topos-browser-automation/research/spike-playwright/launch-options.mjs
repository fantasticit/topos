// 探针共用的「候选启动配置」：剔除自动化标志、保留真实浏览器行为。
// 结论与取舍见 ../spike-playwright.md 第 2 节。
import { CHROME } from './common.mjs';

/** Playwright 默认参数里要去掉的：自动化标志，以及会让专用浏览器不像日常浏览器的开关。 */
export const DROPPED_DEFAULT_ARGS = [
  '--enable-automation', // navigator.webdriver 为真、顶部出现自动化提示条
  '--disable-extensions', // 专用浏览器要允许用户装扩展
  '--disable-component-extensions-with-background-pages',
  '--disable-default-apps',
  '--disable-component-update', // 证书吊销表、安全浏览等组件要能更新
  '--disable-background-networking',
  '--disable-sync',
  '--disable-popup-blocking', // 默认参数会关掉弹窗拦截
  '--disable-back-forward-cache',
  '--disable-field-trial-config',
  '--metrics-recording-only',
  '--use-mock-keychain', // 用假钥匙串时 Cookie 的加密密钥是公开常量
  '--password-store=basic',
  '--unsafely-disable-devtools-self-xss-warnings',
  '--disable-infobars',
  '--force-color-profile=srgb',
];

/** 自己补的参数：都不带自动化痕迹，只是压掉首次运行与崩溃恢复的打扰。 */
export const EXTRA_ARGS = [
  '--no-default-browser-check',
  '--hide-crash-restore-bubble',
  '--disable-session-crashed-bubble',
];

/**
 * 完全自拟的参数表：Playwright 的默认参数一个都不要。
 * 这样做的另一个作用是让 Playwright 启动时不再等「第一个页面」，
 * 否则不开启动窗口的参数会让 launchPersistentContext 一直等到超时。
 */
export const EXPLICIT_ARGS = [
  '--remote-debugging-pipe', // 默认参数全去掉后，管道开关要自己给
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-crash-restore-bubble',
  '--disable-session-crashed-bubble',
  '--disable-search-engine-choice-screen',
  // 下面三个保证窗口被遮住或在后台时页面照常渲染和跑定时器
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
];

export function explicitOptions(userDataDir, extraArgs = []) {
  return {
    executablePath: CHROME,
    headless: false,
    viewport: null,
    ignoreDefaultArgs: true,
    args: [`--user-data-dir=${userDataDir}`, ...EXPLICIT_ARGS, ...extraArgs],
  };
}

export function candidateOptions(extraArgs = []) {
  return {
    executablePath: CHROME,
    headless: false,
    viewport: null, // 不做视口仿真，用真实窗口尺寸
    chromiumSandbox: true, // 不传 --no-sandbox，否则顶部有「不受支持的命令行标记」提示条
    ignoreDefaultArgs: DROPPED_DEFAULT_ARGS,
    args: [...EXTRA_ARGS, ...extraArgs],
  };
}
