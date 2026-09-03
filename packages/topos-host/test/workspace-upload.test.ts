/**
 * 用户上传的文件落进 `uploads/`。
 *
 * 三处必须守住：
 *
 *  - **名字由宿主定，不由客户端定。** 传上来的是用户在文件选择器里挑的那个名字，
 *    里面可以有 `../`、可以有分隔符、可以是绝对路径。照单全收等于把「往工作区外
 *    任意位置写文件」这个能力交给渲染层。
 *  - **不覆盖。** 同名再传一次是"又给了一份"，不是"换掉刚才那份"——覆盖掉的可能
 *    正是模型这一轮正在读的东西，而用户对此毫无察觉。
 *  - **回的是相对路径**（`uploads/xxx`）。界面要把它塞进消息给模型，而绝对路径既
 *    没用（模型在工作区内工作）又泄露了部署方的目录结构。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { saveUploadFor } from '@/uploads.js';

const homes: string[] = [];

function freshHost(): { host: ToposHost; home: string } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-upload-'));
  homes.push(home);
  return { host: new ToposHost({ home, homedir: home, env: {} }), home };
}

afterEach(() => {
  while (homes.length > 0) {
    const home = homes.pop();
    if (home !== undefined) {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }
});

function base64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

describe('用户上传', () => {
  it('落进 uploads/，回相对路径，内容逐字节一致', async () => {
    const { host } = freshHost();
    const workspace = await host.workspaceOf('w1');

    const saved = await saveUploadFor(host, 'w1', '报告.md', base64('# 标题\n正文\n'));

    expect(saved.path).toBe('uploads/报告.md');
    const onDisk = fs.readFileSync(path.join(workspace.scope.root, saved.path), 'utf8');
    expect(onDisk).toBe('# 标题\n正文\n');
  });

  it('名字里的路径成分一律剥掉——不许写到工作区外', async () => {
    const { host } = freshHost();
    const workspace = await host.workspaceOf('w1');

    const escaped = await saveUploadFor(host, 'w1', '../../etc/passwd', base64('x'));

    expect(escaped.path.startsWith('uploads/')).toBe(true);
    expect(escaped.path).not.toContain('..');
    const root = workspace.scope.root;
    const resolved = path.resolve(root, escaped.path);
    expect(resolved.startsWith(path.join(root, 'uploads'))).toBe(true);
  });

  it('绝对路径与分隔符同样只留最后那一段', async () => {
    const { host } = freshHost();

    const saved = await saveUploadFor(host, 'w1', '/tmp/a/b/图.png', base64('x'));

    expect(saved.path).toBe('uploads/图.png');
  });

  it('同名不覆盖：第二份换个名字，两份都在', async () => {
    const { host } = freshHost();
    const workspace = await host.workspaceOf('w1');

    const first = await saveUploadFor(host, 'w1', '同名.txt', base64('第一份'));
    const second = await saveUploadFor(host, 'w1', '同名.txt', base64('第二份'));

    expect(second.path).not.toBe(first.path);
    const dir = path.join(workspace.scope.root, 'uploads');
    expect(fs.readdirSync(dir)).toHaveLength(2);
    expect(fs.readFileSync(path.join(workspace.scope.root, first.path), 'utf8')).toBe('第一份');
  });

  /**
   * **上传落盘的名字必须是「引用得了」的名字。**
   *
   * 界面把工作区文件塞进消息用的是 `@file{标识|名字}`，而 `mention.ts` 的
   * `sanitizeMentionPart` 会把标识里的 `{` `}` `|` **剥掉**（删字符，不是转义）。
   * 花括号从前不在替换表里，于是上传 `设计稿{终版}.png` 会落成同名文件，进消息却成了
   * `uploads/设计稿终版.png`——一条盘上不存在的路径，模型读它拿到 ENOENT。
   *
   * **而这个名字不是用户起的，是宿主留下来的**，他没有任何办法自己发现。
   */
  it('花括号与竖线一律换掉——落盘的名字必须是 mention 引用得了的那一种', async () => {
    const { host } = freshHost();

    const saved = await saveUploadFor(host, 'w1', '设计稿{终版}|副本.png', base64('x'));

    expect(saved.path).not.toMatch(/[{}|]/u);
    expect(saved.path).toBe('uploads/设计稿_终版__副本.png');
  });

  it('空名字不接：那不是一次能落盘的上传', async () => {
    const { host } = freshHost();

    await expect(saveUploadFor(host, 'w1', '   ', base64('x'))).rejects.toThrow();
  });
});
