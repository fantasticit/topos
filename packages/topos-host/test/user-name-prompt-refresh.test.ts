/**
 * **改了称呼，下一轮的系统提示词就得跟着改。**
 *
 * ## 守的是哪一下
 *
 * 用户在设置里把称呼改了，界面上立刻变了，模型却还在用旧的叫他。两条路读的不是
 * 同一份东西：界面读 `desktop/config.json`（每次现读），提示词读
 * `<home>/desktop/prompts/06-user.md`（**经过缓存**）。
 *
 * 缓存不是 bug——`prompt/watch.ts` 开头论证过：「装配每一轮都会发生，每轮重扫目录、
 * 重读文件不可接受」。它给的出口是 `PromptSource.invalidate()`，注释写着
 * 「**手动失效目录缓存——没有监听端口时的退路**」。而桌面 sidecar 恰恰不注入监听
 * 端口（那是开发期的东西），于是「缓存默认永久有效」这条就一路生效到用户面前。
 *
 * `user-prompt.ts` 的文件头预见过这个形态：「分开放会出现『改了名字但模型还叫旧的』，
 * 而那种不一致没有任何地方会报错」。它把两处**写**在了一起，漏的是**读**那一侧。
 *
 * ## 判据落在装配出来的正文上
 *
 * 不断言"调没调 invalidate"——那是实现细节，换个失效方式就得改用例。判据是
 * 「下一次装配出来的系统提示词里是新名字」，那正是用户看得见的那件事。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(made);
  return made;
}

async function openHost() {
  const home = await tempDir('topos-unpr-home-');
  const homedir = await tempDir('topos-unpr-homedir-');
  return new ToposHost({ home, homedir, env: {} });
}

/**
 * 这一轮**模型读得到的那些节**里，用户称呼那一节的正文；没有那一节就是空串。
 *
 * 取 `sections()` 而不是 `assemble()`：后者要把这次运行的全套标志与变量都备齐
 * （`readOnly`、`workspaceRoot`…），而那些与"改了名字跟不跟得上"毫无关系——
 * 备齐它们只会让这条用例在别人给提示词加一个标志时无辜变红。
 */
async function userSectionOf(host: ToposHost, workspaceId: string): Promise<string> {
  const workspace = await host.workspaceOf(workspaceId);
  const sections = await workspace.prompts.sections();
  const user = sections.find((one) => one.id === 'user');
  return user === undefined ? '' : user.render({});
}

describe('改称呼之后的系统提示词', () => {
  it('工作区已经开过一轮，改名之后下一轮就用新称呼', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1');
      await host.rememberName('老赵');
      // **先装一次**：这一次把旧称呼那份读进缓存，正是用户遇到的那个前提。
      expect(await userSectionOf(host, 'w1')).toContain('老赵');

      await host.rememberName('阿岚');

      const after = await userSectionOf(host, 'w1');
      expect(after).toContain('阿岚');
      expect(after).not.toContain('老赵');
    } finally {
      host.dispose();
    }
  });

  /**
   * **清掉称呼时那一节整个消失**，不是留一句"称呼他 空"。
   *
   * 写那一侧本来就是这么做的（`writeUserPromptSection` 给空名字时删文件），
   * 但删完之后缓存里那一节还在——失效这一步同样要覆盖删除。
   */
  it('把称呼清掉之后，那一节不再出现在提示词里', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1');
      await host.rememberName('老赵');
      expect(await userSectionOf(host, 'w1')).toContain('老赵');

      await host.rememberName('');

      expect(await userSectionOf(host, 'w1')).not.toContain('老赵');
    } finally {
      host.dispose();
    }
  });

  /** 多个工作区都开着时，每一个都要跟上——那一节是全局的，不是某个空间私有的。 */
  it('开着的每个工作区都跟着变', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1');
      await host.createWorkspace('w2');
      await host.rememberName('老赵');
      expect(await userSectionOf(host, 'w1')).toContain('老赵');
      expect(await userSectionOf(host, 'w2')).toContain('老赵');

      await host.rememberName('阿岚');

      expect(await userSectionOf(host, 'w1')).toContain('阿岚');
      expect(await userSectionOf(host, 'w2')).toContain('阿岚');
    } finally {
      host.dispose();
    }
  });
});
