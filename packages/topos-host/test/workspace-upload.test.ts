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

import { HostError } from '@/errors.js';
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

/**
 * **判据是「这道闸拒的」，不是「反正抛了」。**
 *
 * `rejects.toThrow()` 在这几条上等于没断：把 `requireRegularFile` 整个删掉，
 * `copyFile` 自己也会对不存在的源抛 ENOENT、对目录抛 EISDIR，照样绿。所以断的是
 * **谁拒的**——`HostError` 且码是 `INVALID_PARAMS`，那是宿主这几道闸的签名；
 * libuv 抛出来的是普通 `Error`，带 `errno`，不是这个。
 */
async function refusedBy(run: Promise<unknown>): Promise<HostError> {
  const error = await run.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(HostError);
  expect((error as HostError).code).toBe('INVALID_PARAMS');
  return error as HostError;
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

  /**
   * **`uploads/` 里一条断链不许把这次上传引到工作区外面去。**
   *
   * 这条路上原本是个真洞，两个环节都跟随符号链接：
   *
   *  1. 挑名字用 `existsSync`，而它**跟着链接走**——一条指向不存在目标的断链，
   *     在它眼里就是"这个名字空着"，于是不改名；
   *  2. 落盘用裸 `writeFile`（默认 flag `'w'` = `O_WRONLY|O_CREAT|O_TRUNC`），
   *     顺着那条链接**在工作区外创建并写入**。
   *
   * 而 `uploads/` 正是模型写得进的目录——这条链接它自己就摆得出来，指向
   * `~/.ssh/authorized_keys` 之类的位置，然后等用户传一份同名附件。
   *
   * 实测过一遍（`existsSync` 对断链回 `false`、裸 `writeFile` 之后工作区外那个
   * 文件带着内容出现了），不是纸上推演。
   *
   * **正确行为是改名**（那个名字确实被占着，只不过占它的是一条链接），不是报错。
   */
  it('落点被一条断链占着时改名，不顺着它写到工作区外', async () => {
    const { host, home } = freshHost();
    const workspace = await host.workspaceOf('w1');
    const outside = path.join(home, '被写到外面去了.pdf');
    const uploads = path.join(workspace.scope.root, 'uploads');
    fs.mkdirSync(uploads, { recursive: true });
    fs.symlinkSync(outside, path.join(uploads, '报告.pdf'));

    const saved = await saveUploadFor(host, 'w1', '报告.pdf', base64('正文'));

    // 真正要守的是这一句：工作区外那个位置一个字节都没被写过。
    expect(fs.existsSync(outside)).toBe(false);
    // 名字判据看见了那条链接，于是让开——落点在工作区内，且不是那条链接本身。
    expect(saved.path).toBe('uploads/报告-2.pdf');
    expect(fs.readFileSync(path.join(workspace.scope.root, saved.path), 'utf8')).toBe('正文');
  });

  /**
   * **模型一句 `ln -s` 就能让 `mkdir` 炸出四种 errno，一条都不许原样上屏。**
   *
   * 界面现在透传宿主的消息，于是裸 `Error` 会变成
   * `ENOENT: … mkdir '/Users/<用户名>/…'` 这种东西——一句英文 errno 加一条绝对路径。
   * 违的是措辞规范，泄的是部署方的目录结构；而这几条比 EACCES 那条更容易触发：
   * 那条要用户自己 chmod，这几条模型自己就摆得出来。
   *
   * 判据落在结构上（有没有 errno 记号、有没有把绝对路径抄给用户），不断言文案。
   */
  it.runIf(process.platform !== 'win32')(
    'uploads 被占住时给的是一句人话，不是裸 errno 加绝对路径',
    async () => {
      const cases: readonly { readonly label: string; readonly make: (at: string) => void }[] = [
        { label: '断链', make: (at) => fs.symlinkSync(path.join(at, '..', '不存在'), at) },
        { label: '指向普通文件的链接', make: (at) => fs.symlinkSync('/etc/hosts', at) },
        { label: '同名普通文件', make: (at) => fs.writeFileSync(at, 'x') },
        { label: '自指链接', make: (at) => fs.symlinkSync(at, at) },
      ];

      for (const one of cases) {
        const { host } = freshHost();
        const workspace = await host.workspaceOf('w1');
        const at = path.join(workspace.scope.root, 'uploads');
        one.make(at);

        const error = await refusedBy(saveUploadFor(host, 'w1', '报告.pdf', base64('正文')));

        expect(error.message, one.label).not.toMatch(/ENOENT|EEXIST|ELOOP|EACCES|mkdir/);
        expect(error.message, one.label).not.toContain(workspace.scope.root);
      }
    },
  );

  /**
   * `uploads/` 读不动时给一句人话，而不是把 errno 与绝对路径摆到用户面前。
   *
   * `lstatSync(…, { throwIfNoEntry: false })` 只吞 ENOENT，EACCES 照抛；而界面现在
   * 把宿主的消息**原样**上屏，于是那条裸异常会变成
   * `EACCES: permission denied, lstat '/Users/<用户名>/…'` ——既不合措辞规范，
   * 也把部署方的目录结构漏了出去。
   *
   * root 跑测试时 chmod 000 仍然读得进去，那种环境下这一条无从谈起。
   */
  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)(
    'uploads 读不动时给的是一句人话，不是裸 errno 加绝对路径',
    async () => {
      const { host } = freshHost();
      const workspace = await host.workspaceOf('w1');
      const uploads = path.join(workspace.scope.root, 'uploads');
      fs.mkdirSync(uploads, { recursive: true });
      fs.chmodSync(uploads, 0o000);
      try {
        const error = await refusedBy(saveUploadFor(host, 'w1', '报告.pdf', base64('正文')));

        // 判据落在结构上：不许带 errno 记号，也不许把绝对路径抄给用户。
        expect(error.message).not.toMatch(/EACCES|ENOENT|lstat/);
        expect(error.message).not.toContain(workspace.scope.root);
      } finally {
        fs.chmodSync(uploads, 0o700);
      }
    },
  );

  /**
   * **`uploads/` 这个目录本身被换成软链时，整条路必须停下来。**
   *
   * 上面那条守的是**最后一段**（文件名）。而落点是 `<工作区根>/uploads/<名字>`，
   * 中间那一段此前从头到尾没人问过它是不是链接：
   *
   *  - `mkdir(dir, { recursive: true })` 对一条**指向已存在目录**的软链**静默成功**
   *    （它 stat 到一个目录，认为"已经有了"）；
   *  - 于是 `occupied` 在**链接目标那个目录**里查名字——查得没错，只是查错了地方；
   *  - `writeFile` / `copyFile` 落的也是那里。`'wx'` 与 `COPYFILE_EXCL` **一点忙都
   *    帮不上**：`O_EXCL` 只管最后一个路径分量，而那一段是个全新的文件名，创建
   *    理所当然成功。
   *
   * 利用起来比断链那条省事得多：模型跑一句 `ln -s ~/.ssh uploads`（新工作区里
   * `uploads/` 还不存在，连删都不用删），此后用户传**任何**附件都落进 `~/.ssh/`，
   * 而界面收到的回执是 `uploads/<名字>`——**用户看到的是一次完全成功的上传**。
   * 断链那条还要求模型猜中用户接下来会传哪个文件名，这条什么都不用猜。
   *
   * 判据因此不能是"最后这一段是不是链接"，而是**"这次落盘的绝对路径 realpath 之后
   * 还在工作区里吗"**——与模型自己的 `Write` 工具同一条判定（`resolveWithinWorkspace`）。
   */
  it.runIf(process.platform !== 'win32')(
    'uploads 整个目录是指向工作区外的软链时当场拒绝，不往外写',
    async () => {
      const { host, home } = freshHost();
      const workspace = await host.workspaceOf('w1');
      const outsideDir = path.join(home, '外面那个目录');
      fs.mkdirSync(outsideDir, { recursive: true });
      fs.symlinkSync(outsideDir, path.join(workspace.scope.root, 'uploads'));

      await refusedBy(saveUploadFor(host, 'w1', '密钥.txt', base64('落到外面去了')));

      expect(fs.readdirSync(outsideDir)).toEqual([]);
    },
  );

  /**
   * **一千个名字都被占之后，给的也得是宿主说得出口的那句话。**
   *
   * 这一条同时是那条**本次带进来的拒绝服务**的登记处：断链在旧判据（`existsSync`）
   * 下隐形，换成 `lstat` 之后开始计数，而摆断链零成本——模型摆满 998 条，用户此后
   * 就再也传不上这个名字。危害比它换掉的那条逃逸低得多，但方向不该含糊。
   *
   * 判据是 `HostError`：裸 `Error` 会走控制面兜底、落地一句通用的 -32000，而界面
   * 刚把宿主的话原样接上——那正好把「宿主说了话用户看不到」重新打开。
   */
  it('同名顶到上限时抛的是宿主说得出口的那一句，不是裸 Error', async () => {
    const { host } = freshHost();
    const workspace = await host.workspaceOf('w1');
    const uploads = path.join(workspace.scope.root, 'uploads');
    fs.mkdirSync(uploads, { recursive: true });
    fs.writeFileSync(path.join(uploads, '报告.pdf'), 'x');
    for (let index = 2; index < 1_000; index += 1) {
      // 断链：零成本，且正是这条上限被"喂满"的真实手法。
      fs.symlinkSync('/不存在的目标', path.join(uploads, `报告-${String(index)}.pdf`));
    }

    await refusedBy(saveUploadFor(host, 'w1', '报告.pdf', base64('正文')));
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

    await refusedBy(copyUploadFor(host, 'w1', path.join(home, '没有这份.txt')));
  });

  /**
   * **不是普通文件的一律拒**：目录、管道、设备节点。
   *
   * 目录这一条最日常：macOS 上的 `.app` 在 POSIX 层就是个目录，而原生文件面板
   * 不加过滤器时照样让人选中它。
   */
  it('目录不接', async () => {
    const { host, home } = freshHost();
    const dir = path.join(home, '一个目录');
    fs.mkdirSync(dir);

    await refusedBy(copyUploadFor(host, 'w1', dir));
  });

  /**
   * **字符设备不接——这一类才是这道闸真正防的东西。**
   *
   * 另外两类（不存在、目录）没有这道闸也只是换个错误码；而 `/dev/zero` 这种东西
   * 一读没有尽头，`copyFile` 会一直写下去直到把磁盘塞满。
   *
   * 用 `/dev/null` 而不是 `/dev/zero` 立这条：**两者是同一类**（`isFile()` 都为假，
   * 走的是同一个分支），但把闸拆掉时 `/dev/null` 只会安静地复制出一个空文件——
   * 用例靠断言变红，而不是靠把这台机器的磁盘写满。
   */
  it.runIf(process.platform !== 'win32')('字符设备不接', async () => {
    const { host } = freshHost();
    const workspace = await host.workspaceOf('w1');

    await refusedBy(copyUploadFor(host, 'w1', '/dev/null'));

    // 拒了就是一个字节都没落：`uploads/` 里不该冒出一个 `null`。
    expect(fs.existsSync(path.join(workspace.scope.root, 'uploads', 'null'))).toBe(false);
  });

  // `mkfifo` 是 POSIX 的东西；Windows 上造不出管道，那里这一条无从谈起。
  it.runIf(process.platform !== 'win32')('管道不接——读起来没有尽头', async () => {
    const { host, home } = freshHost();
    const fifo = path.join(home, '管道');
    expect(spawnSync('mkfifo', [fifo]).status).toBe(0);

    await refusedBy(copyUploadFor(host, 'w1', fifo));
  });

  /**
   * `uploads/` 整个目录被换成软链时，这条路同样得停——利用链与判据写在 base64
   * 那一条上。**两条路落的是同一个目录**，判据也只有一份，所以两条各钉一遍。
   */
  it.runIf(process.platform !== 'win32')(
    'uploads 整个目录是指向工作区外的软链时当场拒绝，不往外写',
    async () => {
      const { host, home } = freshHost();
      const workspace = await host.workspaceOf('w1');
      const source = writeSource(home, '密钥.txt', '落到外面去了');
      const outsideDir = path.join(home, '外面那个目录');
      fs.mkdirSync(outsideDir, { recursive: true });
      fs.symlinkSync(outsideDir, path.join(workspace.scope.root, 'uploads'));

      await refusedBy(copyUploadFor(host, 'w1', source));

      expect(fs.readdirSync(outsideDir)).toEqual([]);
    },
  );

  /**
   * 与 base64 那条同一个洞、同一条修法——**两条路落的是同一个目录**，所以两条
   * 都得守。理由与实测记在那一条上（`落点被一条断链占着时改名…`）。
   */
  it.runIf(process.platform !== 'win32')('落点被一条断链占着时改名，不顺着它写出去', async () => {
    const { host, home } = freshHost();
    const workspace = await host.workspaceOf('w1');
    const source = writeSource(home, '报告.pdf', '正文');
    const outside = path.join(home, '被写到外面去了.pdf');
    const uploads = path.join(workspace.scope.root, 'uploads');
    fs.mkdirSync(uploads, { recursive: true });
    fs.symlinkSync(outside, path.join(uploads, '报告.pdf'));

    const saved = await copyUploadFor(host, 'w1', source);

    expect(fs.existsSync(outside)).toBe(false);
    expect(saved.path).toBe('uploads/报告-2.pdf');
    expect(fs.readFileSync(path.join(workspace.scope.root, saved.path), 'utf8')).toBe('正文');
  });
});
