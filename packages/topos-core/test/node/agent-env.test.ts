/**
 * `topos-windows-runnable` D-W4：受限进程的环境表是**最小可用**，不是最小。
 *
 * 两条判据方向相反，缺一条都会写出错的实现：
 *
 *  1. **凭证一个都不许进**（`topos-sandbox` D10）。运行器不合并 `process.env`，
 *     这里也不许把它变相合并回去。
 *  2. **路径类的键要拷**。砍掉 `USERPROFILE` 不换来任何安全收益——这个后端**根本
 *     不限制读**，进程照样能去 `C:\Users\<me>\` 底下翻；砍掉只是让 git 读不到全局
 *     配置、npm 找不到 prefix。那是安全剧场，代价却是真的。
 */
import { describe, expect, it } from 'vitest';

import { buildAgentProcessEnv, COPIED_KEYS, CREDENTIAL_KEY_PATTERN } from '@/node/agent-env';

const HOST = {
  SystemRoot: 'C:\\Windows',
  SystemDrive: 'C:',
  USERPROFILE: 'C:\\Users\\me',
  APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
  HOMEDRIVE: 'C:',
  HOMEPATH: '\\Users\\me',
  PATH: 'C:\\Program Files\\Git\\cmd;C:\\nope;C:\\Program Files\\nodejs',
  API_TOKEN: 'super-secret',
  AWS_SECRET_ACCESS_KEY: 'super-secret',
  TOPOS_MODEL_API_KEY: 'super-secret',
  GITHUB_PASSWORD: 'super-secret',
  MY_KEYCHAIN: 'super-secret',
};

const PRESENT = new Set([
  'C:\\Program Files\\Git\\cmd\\git.exe',
  'C:\\Program Files\\nodejs\\node.exe',
]);

function windowsEnv(overrides: Partial<Parameters<typeof buildAgentProcessEnv>[0]> = {}) {
  return buildAgentProcessEnv({
    platform: 'win32',
    env: HOST,
    tempDir: 'C:\\Temp',
    nodeDir: 'C:\\Program Files\\Topos\\node',
    isExecutable: (file: string) => PRESENT.has(file),
    ...overrides,
  });
}

describe('buildAgentProcessEnv', () => {
  it('非 win32 返回空表——Unix 侧的空 PATH 欠账本 change 不修', () => {
    expect(buildAgentProcessEnv({ platform: 'darwin', env: HOST, tempDir: '/tmp' })).toEqual({});
  });

  it('给得出系统目录：没有 SystemRoot，Windows 上连 cmd.exe 都找不到', () => {
    const env = windowsEnv();

    expect(env['SystemRoot']).toBe('C:\\Windows');
    expect(env['SystemDrive']).toBe('C:');
    expect(env['PATH']).toContain('C:\\Windows\\System32');
  });

  it('宿主没有 SystemRoot 时也不留空', () => {
    const env = windowsEnv({ env: {} });

    expect(env['SystemRoot']).toBe('C:\\Windows');
    expect(env['PATH']).toContain('C:\\Windows\\System32');
  });

  it('临时区取传入的那个——沙箱策略已经把它列为可写例外', () => {
    const env = windowsEnv();

    expect(env['TEMP']).toBe('C:\\Temp');
    expect(env['TMP']).toBe('C:\\Temp');
  });

  it('系统自带的 PowerShell 落点与当前 Node 都在 PATH 里', () => {
    const env = windowsEnv();

    // 兜底那个壳就住这儿（D-W1）；载荷里再调一次 `powershell` 也要找得到。
    expect(env['PATH']).toContain('C:\\Windows\\System32\\WindowsPowerShell\\v1.0');
    expect(env['PATH']).toContain('C:\\Program Files\\Topos\\node');
  });

  it('宿主 PATH 里**真的有** git / node 的目录才进来，其余不抄', () => {
    const env = windowsEnv();

    expect(env['PATH']).toContain('C:\\Program Files\\Git\\cmd');
    expect(env['PATH']).toContain('C:\\Program Files\\nodejs');
    expect(env['PATH']).not.toContain('C:\\nope');
  });

  it('路径类的用户目录键要拷：砍掉它们只是让 git / npm 坏掉', () => {
    const env = windowsEnv();

    expect(env['USERPROFILE']).toBe('C:\\Users\\me');
    expect(env['APPDATA']).toBe('C:\\Users\\me\\AppData\\Roaming');
    expect(env['LOCALAPPDATA']).toBe('C:\\Users\\me\\AppData\\Local');
    expect(env['HOMEDRIVE']).toBe('C:');
    expect(env['HOMEPATH']).toBe('\\Users\\me');
  });

  /**
   * **语言环境从 argv 挪到了这张表**（`topos-windows-runnable` D-W6）：被消费的那个
   * 受限令牌 runner 没有 `--setenv`，它把自己的环境原样传给子进程。
   *
   * 这一条是承重的（`topos-sandbox` D6.1）：整套 stderr 归因建立在匹配英文诊断上，
   * 而 `strerror()` 按语言环境返回本地化消息——中文系统上拒绝方言与致命签名会
   * **同时**失效，这台机器上的归因能力整体归零。
   */
  it('固定语言环境在表里——沙箱那边发不了 --setenv 了', () => {
    const env = windowsEnv();

    expect(env['LC_ALL']).toBe('C');
    expect(env['LC_MESSAGES']).toBe('C');
  });

  it('凭证一个都不进：整张表里不许出现那个值', () => {
    const env = windowsEnv();

    expect(Object.values(env)).not.toContain('super-secret');
    for (const name of [
      'API_TOKEN',
      'AWS_SECRET_ACCESS_KEY',
      'TOPOS_MODEL_API_KEY',
      'GITHUB_PASSWORD',
      'MY_KEYCHAIN',
    ]) {
      expect(env[name]).toBeUndefined();
    }
  });

  it('键集合是白名单：宿主表里多出来的东西一律不带过去', () => {
    const env = windowsEnv({ env: { ...HOST, RANDOM_HOST_THING: 'x' } });

    expect(env['RANDOM_HOST_THING']).toBeUndefined();
  });

  /**
   * **这条替掉了一条空转的断言。**
   *
   * 原来那条塞 `TEMP: 'C:\\secret-token-dir'` 然后断言 `env['TEMP'] === 'C:\\Temp'`
   * ——恒真，因为 `TEMP` 本来就由 `tempDir` 入参写入，宿主表里那个从来没被读过；
   * 而 `'TEMP'` 这个键名也压根不匹配那条正则。把整个过滤循环删掉，它照样绿。
   * 两份独立评审都点了这一条。
   *
   * 有区分力的那一层不是运行时的输出表（那是个封闭的十三键集合，正则永远不命中），
   * 而是**白名单本身**：往 `COPIED_KEYS` 里加一个像凭证的键，这条当场红。
   */
  it('白名单里的键名一个都不像凭证——这条守的是将来的编辑', () => {
    const offenders = COPIED_KEYS.filter((name) => CREDENTIAL_KEY_PATTERN.test(name));

    expect(offenders, '这些键名会被凭证闸门拦掉，加进白名单没有意义').toEqual([]);
  });
});
