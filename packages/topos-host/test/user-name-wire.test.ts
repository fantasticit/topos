/**
 * **接线**：称呼这件事要从 RPC 一路走到模型看得见的地方。
 *
 * 三段各自可用不代表接上了：配置写得下、提示词节生成得出、装配时目录被算进去——
 * 断哪一段都不报错，只是模型继续叫不出用户的名字。本仓库出过"有实现、有用例、
 * 零调用者"，判据因此落在**宿主对外的那个方法**与**它装配时用的目录**上。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { readDesktopConfig } from '@/desktop-config';
import { userPromptsDir } from '@/user-prompt';
import { withHost } from './support.js';

describe('记住称呼', () => {
  it('写进配置，同时写成模型读得到的那一节', async () => {
    await withHost(async (host, home) => {
      await host.rememberName('老赵');

      expect(readDesktopConfig(home).displayName).toBe('老赵');
      const body = await readFile(path.join(userPromptsDir(home), '06-user.md'), 'utf8');
      expect(body).toContain('老赵');
    });
  });

  it('清掉称呼时那一节也跟着没——两边不许各说各的', async () => {
    await withHost(async (host, home) => {
      await host.rememberName('老赵');

      await host.rememberName('');

      expect(readDesktopConfig(home).displayName).toBeUndefined();
      await expect(
        readFile(path.join(userPromptsDir(home), '06-user.md'), 'utf8'),
      ).rejects.toThrow();
    });
  });

  it('打开工作区时把那个目录算进提示词来源——不算进去等于没写', async () => {
    await withHost(async (host) => {
      await host.rememberName('老赵');

      const workspace = await host.workspaceOf('ws-name');
      const sections = await workspace.prompts.sections();

      const user = sections.find((one) => one.id === 'user');
      expect(user?.render({})).toContain('老赵');
    });
  });
});
