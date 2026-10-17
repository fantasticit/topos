/**
 * **工具面的边界跟着这次运行的模式走**，不再自带第二套。
 *
 * 用户的原话是判据：「我的本意是把 agent 的产物**优先放置**在指定的工作区，但现状是
 * agent 被限制到**只能**在工作区读写文件……现在写用户路径、帮用户起服务等等都跑不起来。」
 *
 * 改之前实测（用 `dist` 直接调工具，策略 `mode: 'danger-full-access'`）：
 *
 * ```
 * Write → {"code":"path-outside-workspace","ok":false,…}   盘上没有文件
 * Read  → {"code":"path-outside-workspace","ok":false,…}
 * ```
 *
 * 也就是说**用户选了「完全访问」，工具面什么都没变**——那一档的语义就是「不设边界」，
 * 而它被工具面另一套与模式无关的判定原样拦住了。
 *
 * 本文件把三档各自该有的边界钉死：
 *
 *  - `danger-full-access`：读写都不设边界（含用户主目录）；
 *  - `workspace-write`：写按**可写根**判，而可写根与 `Bash` 那条路是**同一个函数**
 *    算出来的（`writableRootsFor`）——否则就会长出「Write 写不了临时区而 bash 能」
 *    这种没有任何测试会红的不对称；
 *  - 三档都一样：**读不设防**。三个后端一个都不限制读（bwrap 的 `--ro-bind / /`、
 *    Seatbelt 的 `(allow default)`），命令那条路本来就读得到全盘，工具面拦读只拦得住
 *    `Read`，拦不住 `cat`。
 *
 * **唯一不跟着放开的是 `.topos` 里运行时必需的那几个落点**（`runtimeCriticalReason`）：
 * 边界放开的是「能不能写工作区之外」，不是「能不能改运行时自己的骨头」。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { SandboxMode } from '@/exec/sandbox';
import {
  createEditTool,
  createReadTool,
  createWriteTool,
  guardWritePath,
  type ToolContext,
} from '@/tools';
import { WRITE_REMEDY_BY_MODE } from '@/tools/guard';

import { makeFixture, type Fixture } from './support';

let fixture: Fixture;
/** 用户主目录下真实存在的一个目录——「写用户路径」这条诉求的字面形态。 */
let userDir: string;

function withMode(mode: SandboxMode, extra: Partial<ToolContext> = {}): ToolContext {
  return { ...fixture.ctx, ...extra, policy: { ...fixture.ctx.policy, mode } };
}

beforeEach(() => {
  fixture = makeFixture('follows-mode');
  userDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), '.topos-boundary-')));
});

afterEach(() => {
  fixture.cleanup();
  fs.rmSync(userDir, { recursive: true, force: true });
});

describe('完全访问档：不设边界', () => {
  /*
   * **这一条是用户报的那个 bug 本身。**
   *
   * 断言落在**盘上**而不是返回值：一句 `ok: true` 证明不了字节真的写出去了，
   * 而用户说的「跑不起来」指的正是盘上什么都没有。
   */
  it('Write 写用户主目录下的路径真的落盘——用户选了完全访问就该能写', async () => {
    const target = path.join(userDir, 'note.txt');

    const result = await createWriteTool().execute(
      { path: target, contents: '完全访问档写的\n' },
      withMode('danger-full-access'),
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('完全访问档写的\n');
  });

  it('Read 读得到工作区之外的文件', async () => {
    const outside = path.join(userDir, 'outside.txt');
    fs.writeFileSync(outside, 'OUTSIDE-PAYLOAD\n');

    const result = await createReadTool().execute(
      { path: outside },
      withMode('danger-full-access'),
    );

    expect(result.ok).toBe(true);
    expect(result.output).toBe('OUTSIDE-PAYLOAD\n');
  });

  it('Edit 走同一条判定，改得动工作区之外读过的文件', async () => {
    const target = path.join(userDir, 'edit.txt');
    fs.writeFileSync(target, '原样\n');
    const ctx = withMode('danger-full-access');
    ctx.ledger.markRead(target);

    const result = await createEditTool().execute(
      { path: target, oldText: '原样', newText: '改过了' },
      ctx,
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('改过了\n');
  });
});

describe('工作区可写档：写按可写根判，读照样不设防', () => {
  it('写到可写根之外仍然被拒，且盘上什么都没有——档位没被这次改动废掉', async () => {
    const target = path.join(userDir, 'nope.txt');

    const result = await createWriteTool().execute(
      { path: target, contents: '越界' },
      withMode('workspace-write'),
    );

    expect(result.code).toBe('path-outside-workspace');
    expect(fs.existsSync(target)).toBe(false);
  });

  /*
   * **这一条守的是上游用一个函数消灭掉的那种不对称。**
   *
   * 临时区在 `writableRootsFor` 里（`topos-sandbox` D2 明确承认的例外：shell、编译器、
   * 打包工具都往那儿落中间文件），因此 `bash` 一直写得进去。工具面此前另有一套边界，
   * 于是同一个目录 `Write` 写不进——模型只好绕道 `bash` 去写，而那条路没有登记册、
   * 没有溢出策略。两条路认同一份可写根，这种不对称才长不出来。
   */
  it('临时区写得进——可写根与 Bash 那条路是同一个函数算出来的', async () => {
    const tmp = fs.realpathSync.native(os.tmpdir());
    const target = path.join(tmp, `topos-boundary-${String(process.pid)}.txt`);

    const result = await createWriteTool().execute(
      { path: target, contents: '中间产物' },
      withMode('workspace-write', { tempDirs: [tmp] }),
    );

    try {
      expect(result.ok).toBe(true);
      expect(fs.readFileSync(target, 'utf8')).toBe('中间产物');
    } finally {
      fs.rmSync(target, { force: true });
    }
  });

  it('策略显式列名的额外可写根同样认——两条路认的是同一份清单', async () => {
    const target = path.join(userDir, 'state.json');
    const ctx = withMode('workspace-write');

    const result = await createWriteTool().execute(
      { path: target, contents: '{}' },
      {
        ...ctx,
        policy: { ...ctx.policy, extraWritableRoots: [userDir] },
      },
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('{}');
  });

  it('文件写入每次解析目标，派生落点换成逃逸软链后不会沿旧授权写出去', async () => {
    const landing = path.join(fixture.root, 'out');
    fs.mkdirSync(landing);
    const ctx = withMode('workspace-write');
    const policy = {
      ...ctx.policy,
      extraWritableRoots: [landing],
      workspaceConstrainedWritableRoots: [landing],
      workspaceConstrainedRootIdentity: fixture.root,
    };
    fs.rmSync(landing, { recursive: true });
    fs.symlinkSync(userDir, landing, process.platform === 'win32' ? 'junction' : 'dir');

    const result = await createWriteTool().execute(
      { path: path.join(landing, 'escaped.txt'), contents: '不应写出' },
      { ...ctx, policy },
    );

    expect(result.code).toBe('path-outside-workspace');
    expect(fs.existsSync(path.join(userDir, 'escaped.txt'))).toBe(false);
  });

  it('审批只为当前调用列名的路径在受限档下可写', async () => {
    const target = path.join(userDir, 'approved.txt');

    const result = await createWriteTool().execute(
      { path: target, contents: '经本次审批写入' },
      withMode('workspace-write', {
        callApproval: { kind: 'path', root: userDir, access: 'write' },
      }),
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('经本次审批写入');
  });

  it('只读档也只对冻结的已批准写入调用临时开放目标目录', async () => {
    const target = path.join(userDir, 'approved-read-only.txt');

    const result = await createWriteTool().execute(
      { path: target, contents: '单次授权' },
      withMode('read-only', {
        callApproval: { kind: 'path', root: userDir, access: 'write' },
      }),
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('单次授权');
  });

  it('Read 读得到工作区之外——三个后端一个都不限制读，拦下 Read 只拦得住 Read 自己', async () => {
    const outside = path.join(userDir, 'log.txt');
    fs.writeFileSync(outside, '外面的日志\n');

    const result = await createReadTool().execute({ path: outside }, withMode('workspace-write'));

    expect(result.ok).toBe(true);
    expect(result.output).toBe('外面的日志\n');
  });

  /*
   * 边界判定仍然是**先 realpath 再词法**：只测 `..` 的话，一份「先词法后 realpath」的
   * 错误实现照样能过，而那正是软链越狱的形态。
   */
  it('工作区内指向外部的软链写不出去——解析顺序没有跟着边界一起松掉', async () => {
    const outside = path.join(userDir, 'linked.txt');
    fs.writeFileSync(outside, '原样\n');
    const windows = process.platform === 'win32';
    const alias = windows ? path.join('alias', 'linked.txt') : 'alias.txt';
    fs.symlinkSync(
      windows ? userDir : outside,
      path.join(fixture.root, windows ? 'alias' : 'alias.txt'),
      windows ? 'junction' : 'file',
    );

    const result = await createWriteTool().execute(
      { path: alias, contents: '穿出去了' },
      withMode('workspace-write'),
    );

    expect(result.code).toBe('path-outside-workspace');
    expect(fs.readFileSync(outside, 'utf8')).toBe('原样\n');
  });

  it('只读档下可写根是空表，写入闸本身也拦得住——不必依赖模式闸先拦一道', () => {
    const outcome = guardWritePath(withMode('read-only'), 'x.txt');

    expect(outcome.kind).toBe('rejected');
    expect(outcome.kind === 'rejected' ? outcome.result.code : undefined).toBe(
      'path-outside-workspace',
    );
  });

  /*
   * 越界回执指的下一步跟着档位走：只读档的下一步是可写模式，不是完全访问——
   * 无人值守下没有人能把它改成完全访问，交互下也不该一步跳过可写档。
   */
  it.each(['read-only', 'workspace-write'] as const)(
    '%s 档的越界回执给的是这一档的下一步',
    (mode) => {
      const outcome = guardWritePath(withMode(mode), path.join(userDir, 'x.txt'));
      const text = outcome.kind === 'rejected' ? outcome.result.output : '';
      const other = mode === 'read-only' ? 'workspace-write' : 'read-only';

      expect([
        text.includes(WRITE_REMEDY_BY_MODE[mode]),
        text.includes(WRITE_REMEDY_BY_MODE[other]),
      ]).toEqual([true, false]);
    },
  );
});

/**
 * **边界放开，`.topos` 里运行时必需的那几个落点一个都没放开。**
 *
 * 这两件事此前看起来是一件，只因为数据根恰好落在工作区之外——那是**巧合形态的
 * 保护**，边界一放开就没了。放开的是「能不能写工作区之外」，不是「能不能改运行时
 * 自己的骨头」：会话日志可写就等于历史可以被改，而改过之后没有任何地方看得出来。
 */
describe('运行时必需的落点：三档都拒', () => {
  let home: string;

  function underHome(...segments: string[]): string {
    return path.join(home, ...segments);
  }

  function fullAccess(): ToolContext {
    return withMode('danger-full-access', { agentHome: home });
  }

  beforeEach(() => {
    home = path.join(fixture.base, 'home');
    fs.mkdirSync(path.join(home, 'users'), { recursive: true });
    fs.mkdirSync(path.join(home, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(home, 'desktop', 'scratch-a'), { recursive: true });
  });

  it('完全访问档下也改不了会话日志——审计链不归沙箱档位管', async () => {
    const target = underHome('users', 'u1', 'events.jsonl');

    const result = await createWriteTool().execute(
      { path: target, contents: '伪造' },
      fullAccess(),
    );

    expect(result.ok).toBe(false);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('完全访问档下也删不掉捆绑的运行时——拒绝理由说得出后果', async () => {
    const target = underHome('bin', 'node');

    const result = await createWriteTool().execute(
      { path: target, contents: '#!/bin/sh' },
      fullAccess(),
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('运行时必需');
    expect(fs.existsSync(target)).toBe(false);
  });

  it('明文配置同样改不得', async () => {
    const result = await createWriteTool().execute(
      { path: underHome('config.json'), contents: '{}' },
      fullAccess(),
    );

    expect(result.ok).toBe(false);
    expect(fs.existsSync(underHome('config.json'))).toBe(false);
  });

  it('单次路径授权也不能覆盖运行时强制保护', async () => {
    const target = underHome('users', 'u1', 'events.jsonl');

    const result = await createWriteTool().execute(
      { path: target, contents: '伪造' },
      {
        ...fullAccess(),
        callApproval: { kind: 'path', root: path.dirname(target), access: 'write' },
      },
    );

    expect(result.ok).toBe(false);
    expect(fs.existsSync(target)).toBe(false);
  });

  /*
   * **保护只到点名的那几个为止**，不是「整个 `.topos` 都碰不得」。
   * 前者是一份说得出理由的清单，后者会把「改条目」这类正当操作一起拦掉——
   * 而拦掉之后模型看不出为什么，只会换个写法反复重试。
   */
  it('数据根里没被点名的目录照写——保护的是那几个落点，不是整棵树', async () => {
    const target = underHome('desktop', 'scratch-a', 'dusk.json');

    const result = await createWriteTool().execute(
      { path: target, contents: '{"id":"dusk"}' },
      fullAccess(),
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('{"id":"dusk"}');
  });

  /*
   * **工作区本来就住在 `<home>/users/…` 下面**，因此这条名单只对**工作区之外**生效。
   * 少了这个限定，`Write a.txt` 这种最普通的调用会当场撞上 `users` 那一条——
   * 拿掉 `guardWritePath` 里那个 `containsPath(workspaceRoot, …)`，这条立刻变红。
   */
  it('工作区自己住在数据根里，照样写得进——保护的范围是工作区之外', async () => {
    const inside = path.join(home, 'users', 'u1', 'workspaces', 'w1', 'files');
    fs.mkdirSync(inside, { recursive: true });
    const ctx: ToolContext = {
      ...fixture.ctx,
      agentHome: home,
      policy: { ...fixture.ctx.policy, workspaceRoot: inside },
    };

    const result = await createWriteTool().execute({ path: 'a.txt', contents: '照常写' }, ctx);

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(inside, 'a.txt'), 'utf8')).toBe('照常写');
  });

  it('同一份布局下，工作区旁边的会话日志仍然写不得', async () => {
    const files = path.join(home, 'users', 'u1', 'workspaces', 'w1', 'files');
    const log = path.join(home, 'users', 'u1', 'workspaces', 'w1', 'sessions', 's1.jsonl');
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.mkdirSync(files, { recursive: true });
    const ctx: ToolContext = {
      ...fixture.ctx,
      agentHome: home,
      policy: { mode: 'danger-full-access', workspaceRoot: files },
    };

    const result = await createWriteTool().execute({ path: log, contents: '伪造' }, ctx);

    expect(result.ok).toBe(false);
    expect(fs.existsSync(log)).toBe(false);
  });
});
