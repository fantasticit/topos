/**
 * 系统代理设置：环境变量缺席时的第三个来源。
 *
 * 从 Finder / 开始菜单启动的桌面应用拿不到 shell 里的 `HTTPS_PROXY`，而开着 fake-ip 代理的
 * 机器上，不走代理就一个外网页面都抓不到。所以按平台读系统设置：
 *
 * - macOS：`scutil --proxy`（HTTPEnable / HTTPProxy / HTTPPort、HTTPS 同理、ExceptionsList）；
 * - Windows：`reg query HKCU\…\Internet Settings`（ProxyEnable / ProxyServer / ProxyOverride）；
 * - 其余平台只认环境变量。
 *
 * **自动代理配置脚本（PAC）不支持**：执行 PAC 要一个 JavaScript 沙箱与 `FindProxyForURL`
 * 的整套语义。探测到「只有 PAC」时如实报告，由抓取失败的报错告诉用户去填代理地址。
 *
 * 子进程经注入的 runner 调用（用例给样本输出，不起真进程）；结果在进程内缓存一小段时间，
 * 每轮运行都读一遍系统设置没有必要，而用户改了代理设置又该很快生效。
 */
import { execFile } from 'node:child_process';

import type { ProxySettings } from './route.js';

export type SystemProxy =
  | { readonly kind: 'none' }
  | { readonly kind: 'pac' }
  | { readonly kind: 'proxy'; readonly settings: ProxySettings };

/** 跑一条命令拿标准输出；失败（命令不存在、非零退出、超时）抛错。 */
export type CommandRunner = (command: string, args: readonly string[]) => Promise<string>;

const COMMAND_TIMEOUT_MS = 2_000;
export const SYSTEM_PROXY_TTL_MS = 30_000;
const WINDOWS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

export const execRunner: CommandRunner = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      { timeout: COMMAND_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => (error === null ? resolve(stdout) : reject(error)),
    );
  });

function proxyUrl(host: string | undefined, port: string | undefined): string | undefined {
  if (host === undefined || host.trim() === '') {
    return undefined;
  }
  const authority = port === undefined || port === '' ? host.trim() : `${host.trim()}:${port}`;
  return /^[a-z][a-z0-9+.-]*:\/\//iu.test(authority) ? authority : `http://${authority}`;
}

function resultOf(
  httpProxy: string | undefined,
  httpsProxy: string | undefined,
  noProxy: readonly string[],
  pac: boolean,
): SystemProxy {
  if (httpProxy !== undefined || httpsProxy !== undefined) {
    return { kind: 'proxy', settings: { httpProxy, httpsProxy, noProxy } };
  }
  return pac ? { kind: 'pac' } : { kind: 'none' };
}

/** 解析 `scutil --proxy` 的输出。 */
export function parseScutilProxy(output: string): SystemProxy {
  const fields = new Map<string, string>();
  const exceptions: string[] = [];
  let inExceptions = false;
  for (const raw of output.split(/\r?\n/u)) {
    const line = raw.trim();
    if (inExceptions) {
      if (line.startsWith('}')) {
        inExceptions = false;
        continue;
      }
      const entry = /^\d+\s*:\s*(.+)$/u.exec(line)?.[1];
      if (entry !== undefined) {
        exceptions.push(entry.trim().toLowerCase());
      }
      continue;
    }
    if (/^ExceptionsList\s*:\s*<array>/u.test(line)) {
      inExceptions = true;
      continue;
    }
    const match = /^(\w+)\s*:\s*(.*)$/u.exec(line);
    if (match?.[1] !== undefined) {
      fields.set(match[1], (match[2] ?? '').trim());
    }
  }
  const enabled = (key: string): boolean => fields.get(key) === '1';
  return resultOf(
    enabled('HTTPEnable') ? proxyUrl(fields.get('HTTPProxy'), fields.get('HTTPPort')) : undefined,
    enabled('HTTPSEnable')
      ? proxyUrl(fields.get('HTTPSProxy'), fields.get('HTTPSPort'))
      : undefined,
    exceptions,
    enabled('ProxyAutoConfigEnable'),
  );
}

/** `ProxyServer` 两种写法：`host:port`（全协议共用）或 `http=h:p;https=h:p`。 */
function windowsServers(server: string): { http?: string; https?: string } {
  if (!server.includes('=')) {
    const shared = proxyUrl(server, undefined);
    return { ...(shared === undefined ? {} : { http: shared, https: shared }) };
  }
  const found: { http?: string; https?: string } = {};
  for (const part of server.split(';')) {
    const [scheme, value] = part.split('=', 2).map((one) => one.trim());
    const url = proxyUrl(value, undefined);
    if (url !== undefined && (scheme === 'http' || scheme === 'https')) {
      found[scheme] = url;
    }
  }
  return found;
}

/** 解析 `reg query "HKCU\…\Internet Settings"` 的输出。 */
export function parseRegQueryProxy(output: string): SystemProxy {
  const values = new Map<string, string>();
  for (const raw of output.split(/\r?\n/u)) {
    const match = /^\s+(\w+)\s+REG_\w+\s+(.*)$/u.exec(raw);
    if (match?.[1] !== undefined) {
      values.set(match[1], (match[2] ?? '').trim());
    }
  }
  const pac = (values.get('AutoConfigURL') ?? '') !== '';
  if (Number(values.get('ProxyEnable') ?? '0') === 0) {
    return pac ? { kind: 'pac' } : { kind: 'none' };
  }
  const servers = windowsServers(values.get('ProxyServer') ?? '');
  const noProxy = (values.get('ProxyOverride') ?? '')
    .split(';')
    .map((one) => one.trim().toLowerCase())
    .filter((one) => one !== '' && one !== '<local>');
  return resultOf(servers.http, servers.https, noProxy, pac);
}

/** 读一次本机系统代理。读不出来（命令失败、平台不支持）按没有处理。 */
export async function readSystemProxy(
  platform: NodeJS.Platform,
  runner: CommandRunner,
): Promise<SystemProxy> {
  try {
    if (platform === 'darwin') {
      return parseScutilProxy(await runner('scutil', ['--proxy']));
    }
    if (platform === 'win32') {
      return parseRegQueryProxy(await runner('reg', ['query', WINDOWS_KEY]));
    }
  } catch {
    return { kind: 'none' };
  }
  return { kind: 'none' };
}

interface CacheEntry {
  readonly at: number;
  readonly value: Promise<SystemProxy>;
}

let cache: CacheEntry | undefined;

/** 带进程内缓存的读取。`now` 与 runner 可注入，用例据此验证缓存与过期。 */
export function cachedSystemProxy(
  platform: NodeJS.Platform,
  runner: CommandRunner,
  now: () => number = Date.now,
): Promise<SystemProxy> {
  const at = now();
  if (cache !== undefined && at - cache.at < SYSTEM_PROXY_TTL_MS) {
    return cache.value;
  }
  const value = readSystemProxy(platform, runner);
  cache = { at, value };
  return value;
}

/** 仅供用例：清掉进程内缓存。 */
export function resetSystemProxyCache(): void {
  cache = undefined;
}
