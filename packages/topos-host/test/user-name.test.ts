/**
 * **用户的称呼要真的到模型那儿。**
 *
 * 引导页问一句"怎么称呼你"，如果答案只躺在 `desktop/config.json` 里、界面上打个招呼
 * 就完了，那一步就是白问的——用户期待的是**它记住了**，而"记住"这件事唯一看得见的
 * 形态是：下一句话它就这么叫你。
 *
 * 落点是宿主自己的提示词目录（`<home>/desktop/prompts/`）：人格属于部署方，core 的
 * 基础节明写着不带人格（`topos-host/src/prompts.ts`）。而那一节是**动态**的——
 * 名字来自用户，不能写死在包里的静态文件里，所以由这里生成。
 */
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readDesktopConfig, writeDesktopConfig } from '@/desktop-config';
import { rememberUserName, userPromptsDir, writeUserPromptSection } from '@/user-prompt';

const homes: string[] = [];

async function freshHome(): Promise<string> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-user-name-'));
  homes.push(home);
  return home;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

describe('用户的称呼', () => {
  it('存得住，且合并写不抹掉同一份配置里的别的东西', async () => {
    const home = await freshHome();
    writeDesktopConfig(home, { user: 'u1', workspaceId: 'ws1' });

    writeDesktopConfig(home, { displayName: '老赵' });

    const config = readDesktopConfig(home);
    expect([config.displayName, config.user, config.workspaceId]).toEqual(['老赵', 'u1', 'ws1']);
  });

  it('空白名字当作没配——一个全是空格的称呼比没有更糟', async () => {
    const home = await freshHome();

    writeDesktopConfig(home, { displayName: '   ' });

    expect(readDesktopConfig(home).displayName).toBeUndefined();
  });

  it('写下称呼之后，宿主的提示词目录里有一节带着那个名字', async () => {
    const home = await freshHome();

    await writeUserPromptSection(home, '老赵');

    const body = await readFile(path.join(userPromptsDir(home), '06-user.md'), 'utf8');
    expect(body).toContain('老赵');
    // 分节要能被装配器认出来：缺 id / order 的那一节会在装配时被丢掉或撞序。
    expect(body).toMatch(/^---\r?\nid: user\r?\norder: 6\r?\n---/);
  });

  it('没有称呼就把那一节删掉——不许给模型一个空的称呼', async () => {
    const home = await freshHome();
    await writeUserPromptSection(home, '老赵');

    await writeUserPromptSection(home, undefined);

    await expect(readFile(path.join(userPromptsDir(home), '06-user.md'), 'utf8')).rejects.toThrow();
  });

  it('空串是一个答案："不用称呼我"——连同标记一起记下来', async () => {
    const home = await freshHome();

    await rememberUserName(home, '   ');

    const config = readDesktopConfig(home);
    // 名字没了，但"问过了"留下来：不留的话用户每次开机都被同一屏引导挡住。
    expect([config.displayName, config.nameSkipped]).toEqual([undefined, true]);
  });

  it('给了名字就不必记那个标记——有名字本身就不会再问', async () => {
    const home = await freshHome();

    await rememberUserName(home, '老赵');

    expect(readDesktopConfig(home).nameSkipped).toBeUndefined();
  });

  it('标记只认 `true`：坏字段当作没问过，方向是再问一遍', async () => {
    const home = await freshHome();
    writeDesktopConfig(home, { displayName: '老赵' });
    const file = path.join(home, 'desktop', 'config.json');
    await writeFile(file, JSON.stringify({ nameSkipped: 'yes' }), 'utf8');

    expect(readDesktopConfig(home).nameSkipped).toBeUndefined();
  });

  it('目录总是造出来——`promptDirs` 是 fail-closed 的，缺目录会让整次装配抛错', async () => {
    const home = await freshHome();

    await writeUserPromptSection(home, undefined);

    // 目录不存在时 `readdir` 会抛；这里既证明它在，也证明没留下半节残文。
    expect(await readdir(userPromptsDir(home))).toEqual([]);
  });
});
