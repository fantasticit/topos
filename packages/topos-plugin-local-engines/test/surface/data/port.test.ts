/**
 * 界面申请授权的退路与检查判断「能否重新授权」共用 `grantCommandsOf`：第一次找不到程序时按
 * 它的次序再试，都失败时交回第一次的错误。
 */
import { describe, expect, it } from 'vitest';

import { grantCommandsOf } from '@/codex-program.js';
import { createLocalEnginesPort } from '@/surface/data/port.js';

function platform(found: ReadonlySet<string>) {
  const tried: string[] = [];
  const client = {
    async callControl(): Promise<unknown> {
      throw new Error('本用例不调插件 control');
    },
    async call(_method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> {
      const [request] = (params?.requests ?? []) as readonly { readonly command: string }[];
      tried.push(request!.command);
      if (!found.has(request!.command)) {
        throw Object.assign(new Error('未找到可执行程序。'), { code: 'NOT_FOUND' });
      }
      return { authorized: true };
    },
  };
  return { tried, port: createLocalEnginesPort(client) };
}

describe('申请授权时的退路', () => {
  const codex = { id: 'engine:codex', provider: 'codex' as const, command: 'codex' };

  it('首选命令找不到时按共享次序试退路', async () => {
    const [, fallback] = grantCommandsOf('codex', 'codex');
    const { tried, port } = platform(new Set([fallback!]));

    await expect(port.authorize?.(codex)).resolves.toBe(true);
    expect(tried).toEqual(grantCommandsOf('codex', 'codex'));
  });

  it('都找不到时交回第一次的错误', async () => {
    const { tried, port } = platform(new Set());

    await expect(port.authorize?.(codex)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(tried).toEqual(grantCommandsOf('codex', 'codex'));
  });

  it('没有退路的程序只试一次', async () => {
    const { tried, port } = platform(new Set());
    const claude = { id: 'engine:claude', provider: 'claude' as const, command: 'claude' };

    await expect(port.authorize?.(claude)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(tried).toEqual(['claude']);
  });
});
