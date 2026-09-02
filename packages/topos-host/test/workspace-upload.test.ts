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
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { copyUploadFor, saveUploadFor } from '@/uploads.js';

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

/**
 * **桌面端那条：收一条本机路径，宿主自己去读。**
 *
 * 存在的理由与 `skill.install-dir` 一字不差：webview 里的 `File` 说不出自己在盘上
 * 的位置，于是附件此前只能「读进内存 → base64（+33%）→ 单帧 JSON-RPC」。一份
 * 200 MB 的文件在那条路上会让 webview 主线程同步序列化几百 MB 字符串（实测
 * `JSON.stringify` 838 ms、常驻 1.8 GB），界面全无反应后进程被按内存杀掉。
 *
 * 起名的规矩与 base64 那条**同一份**（`uploadNameOf` + `freshUploadName`）——两条路
 * 落的是同一个目录，各写一份名字规矩必然漂移，而漂移的形态是"同名覆盖"这种不报错的。
 */
describe('用户上传（走本机路径）', () => {
  function writeSource(dir: string, name: string, text: string): string {
    const file = path.join(dir, name);
    fs.writeFileSync(file, text, 'utf8');
    return file;
  }

  it('复制进 uploads/，回相对路径，内容逐字节一致', async () => {
    const { host, home } = freshHost();
    const workspace = await host.workspaceOf('w1');
    const source = writeSource(home, '报告.md', '# 标题\n正文\n');

    const saved = await copyUploadFor(host, 'w1', source);

    expect(saved.path).toBe('uploads/报告.md');
    expect(saved.bytes).toBe(Buffer.byteLength('# 标题\n正文\n', 'utf8'));
    expect(fs.readFileSync(path.join(workspace.scope.root, saved.path), 'utf8')).toBe(
      '# 标题\n正文\n',
    );
    // 原件仍在：这是复制，不是搬走用户的文件。
    expect(fs.existsSync(source)).toBe(true);
  });

  it('落点只认最后一段——渲染层给的路径不决定写到哪', async () => {
    const { host, home } = freshHost();
    const workspace = await host.workspaceOf('w1');
    const source = writeSource(home, '图.png', 'x');

    const saved = await copyUploadFor(host, 'w1', source);

    const root = workspace.scope.root;
    expect(saved.path).toBe('uploads/图.png');
    expect(path.resolve(root, saved.path).startsWith(path.join(root, 'uploads'))).toBe(true);
  });

  it('同名不覆盖：第二份换个名字，两份都在', async () => {
    const { host, home } = freshHost();
    const workspace = await host.workspaceOf('w1');
    const first = writeSource(home, '同名.txt', '第一份');

    const one = await copyUploadFor(host, 'w1', first);
    fs.writeFileSync(first, '第二份', 'utf8');
    const two = await copyUploadFor(host, 'w1', first);

    expect(two.path).not.toBe(one.path);
    expect(fs.readdirSync(path.join(workspace.scope.root, 'uploads'))).toHaveLength(2);
    expect(fs.readFileSync(path.join(workspace.scope.root, one.path), 'utf8')).toBe('第一份');
  });

  it('路径不存在时说出来，而不是落成一个空文件', async () => {
    const { host, home } = freshHost();

    await expect(copyUploadFor(host, 'w1', path.join(home, '没有这份.txt'))).rejects.toThrow();
  });

  /**
   * **不是普通文件的一律拒**：目录、管道、设备节点。
   *
   * 目录复制不进 `uploads/` 里的一个文件名；而 `/dev/zero` 这类东西一读就没有尽头，
   * 一次调用能把磁盘写满——那不是任何用户在文件对话框里挑得出来的东西。
   */
  it('目录不接', async () => {
    const { host, home } = freshHost();
    const dir = path.join(home, '一个目录');
    fs.mkdirSync(dir);

    await expect(copyUploadFor(host, 'w1', dir)).rejects.toThrow();
  });

  // `mkfifo` 是 POSIX 的东西；Windows 上造不出管道，那里这一条无从谈起。
  it.runIf(process.platform !== 'win32')('管道不接——读起来没有尽头', async () => {
    const { host, home } = freshHost();
    const fifo = path.join(home, '管道');
    expect(spawnSync('mkfifo', [fifo]).status).toBe(0);

    await expect(copyUploadFor(host, 'w1', fifo)).rejects.toThrow();
  });
});
