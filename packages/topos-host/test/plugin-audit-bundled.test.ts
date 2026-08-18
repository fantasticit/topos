/**
 * **自带的插件也审计得了。**
 *
 * 实测撞到的原话：「清单读不出来，无法审计，因此不能启用。」
 *
 * 原因是 `plugin.list` 改用了发现器（自带 + 用户装的），而 `plugin.audit` 还留在旧路径上
 * ——它按 `<home>/plugins/<id>/package.json` 去 `DocStore` 里读，而自带的那份根本不在
 * 那个目录。于是插件列得出来、点启用却过不了审计这一关，用户被卡死在"看得见摸不着"。
 *
 * 这类事故的形状值得记下来：**同一个东西有两条查找路径**，改了一条没改另一条。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';

const homes: string[] = [];

function freshHost(): ToposHost {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-audit-'));
  homes.push(home);
  return new ToposHost({ home, homedir: home, env: {} });
}

afterEach(() => {
  for (const home of homes.splice(0)) {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

async function call(host: ToposHost, method: string, params?: Record<string, unknown>) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method,
    ...(params === undefined ? {} : { params }),
  });
}

describe('自带插件的审计与启用', () => {
  it('审计得出它声明了什么——这是启用之前唯一的判据', async () => {
    const host = freshHost();

    const reply = (await call(host, 'plugin.audit', { id: '@topos/plugin-vision' })) as {
      result?: { manifest?: { capabilities?: string[]; tools?: { name: string }[] } };
      error?: unknown;
    };

    expect(reply.error).toBeUndefined();
    // 审计给的是清单本身：用户据它决定要不要点启用。
    expect(reply.result?.manifest?.capabilities).toEqual(['workspace-read', 'network']);
    expect(reply.result?.manifest?.tools?.map((one) => one.name)).toEqual(['image_describe']);
  });

  it('审计过之后启用得了，且列表里真的变成启用', async () => {
    const host = freshHost();

    await call(host, 'plugin.enable', { id: '@topos/plugin-vision' });
    const listed = (await call(host, 'plugin.list')) as {
      result?: { id: string; enabled: boolean }[];
    };

    expect(listed.result?.find((one) => one.id === '@topos/plugin-vision')?.enabled).toBe(true);
  });

  it('不存在的插件仍然报不存在——别把这条一起放宽了', async () => {
    const host = freshHost();

    const reply = (await call(host, 'plugin.audit', { id: '@me/没这个' })) as {
      error?: { message?: string; data?: { code?: string } };
    };

    // 判据是**那个码**：靠"有没有 error"分不出"插件不存在"与"清单坏了"。
    expect(reply.error?.data?.code).toBe('PLUGIN_NOT_FOUND');
  });
});
