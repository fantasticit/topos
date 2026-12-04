/**
 * 界面申请与撤销授权的口子：
 * - 「使用本机账号」一次申请检查与登录两份请求；几款一次申请（一次弹窗）。
 * - 申请授权的退路与检查判断「能否重新授权」共用 `grantCommandsOf`：第一次找不到程序时按它的
 *   次序再试，都失败时交回第一次的错误；几款一次申请失败时退回逐款申请。
 * - 撤销只交请求与程序标识，不带命令。
 */
import { describe, expect, it } from 'vitest';

import { grantCommandsOf } from '@/codex-program.js';
import {
  createLocalEnginesPort,
  LOCAL_ENGINES_CHECK_REQUEST_ID,
  LOCAL_ENGINES_LOGIN_REQUEST_ID,
} from '@/surface/data/port.js';

interface Sent {
  readonly method: string;
  readonly requests: readonly Readonly<Record<string, string>>[];
}

function platform(found: ReadonlySet<string>) {
  const sent: Sent[] = [];
  const client = {
    async callControl(): Promise<unknown> {
      throw new Error('本用例不调插件 control');
    },
    async call(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> {
      const requests = (params?.requests ?? []) as readonly Readonly<Record<string, string>>[];
      sent.push({ method, requests });
      if (method === 'process-grants.revoke') {
        return { revoked: true };
      }
      if (requests.some((request) => !found.has(request['command']!))) {
        throw Object.assign(new Error('未找到可执行程序。'), { code: 'NOT_FOUND' });
      }
      return { authorized: true };
    },
  };
  const tried = () => sent.map((one) => one.requests.map((request) => request['command']));
  return { sent, tried, port: createLocalEnginesPort(client) };
}

const codex = { id: 'engine:codex', provider: 'codex' as const, command: 'codex' };
const claude = { id: 'engine:claude', provider: 'claude' as const, command: 'claude' };

describe('使用本机账号：一次申请两份请求', () => {
  it('一款：检查与登录两份请求在同一次申请里，命令相同', async () => {
    const { sent, port } = platform(new Set(['claude']));

    await expect(port.authorize?.([claude])).resolves.toBe(true);
    expect(sent).toEqual([
      {
        method: 'process-grants.authorize',
        requests: [
          { requestId: LOCAL_ENGINES_CHECK_REQUEST_ID, executableId: 'claude', command: 'claude' },
          { requestId: LOCAL_ENGINES_LOGIN_REQUEST_ID, executableId: 'claude', command: 'claude' },
        ],
      },
    ]);
  });

  it('两款：四份请求一次申请', async () => {
    const { sent, port } = platform(new Set(['claude', 'codex']));

    await expect(port.authorize?.([codex, claude])).resolves.toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.requests.map((request) => request['executableId'])).toEqual([
      'codex',
      'codex',
      'claude',
      'claude',
    ]);
  });

  it('两款一次申请失败：退回逐款申请（各自带退路）', async () => {
    const [, fallback] = grantCommandsOf('codex', 'codex');
    const { tried, port } = platform(new Set([fallback!, 'claude']));

    await expect(port.authorize?.([codex, claude])).resolves.toBe(true);
    expect(tried()).toEqual([
      ['codex', 'codex', 'claude', 'claude'],
      ['codex', 'codex'],
      [fallback, fallback],
      ['claude', 'claude'],
    ]);
  });
});

describe('申请授权时的退路', () => {
  it('首选命令找不到时按共享次序试退路', async () => {
    const [, fallback] = grantCommandsOf('codex', 'codex');
    const { tried, port } = platform(new Set([fallback!]));

    await expect(port.authorize?.([codex])).resolves.toBe(true);
    expect(tried().map(([command]) => command)).toEqual(grantCommandsOf('codex', 'codex'));
  });

  it('都找不到时交回第一次的错误', async () => {
    const { tried, port } = platform(new Set());

    await expect(port.authorize?.([codex])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(tried().map(([command]) => command)).toEqual(grantCommandsOf('codex', 'codex'));
  });

  it('没有退路的程序只试一次', async () => {
    const { tried, port } = platform(new Set());

    await expect(port.authorize?.([claude])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(tried()).toEqual([['claude', 'claude']]);
  });
});

describe('撤销授权', () => {
  it('撤这一款的检查与登录两份请求，只交请求与程序标识', async () => {
    const { sent, port } = platform(new Set());

    await port.revoke?.(codex);
    expect(sent).toEqual([
      {
        method: 'process-grants.revoke',
        requests: [
          { requestId: LOCAL_ENGINES_CHECK_REQUEST_ID, executableId: 'codex' },
          { requestId: LOCAL_ENGINES_LOGIN_REQUEST_ID, executableId: 'codex' },
        ],
      },
    ]);
  });
});
