/**
 * **换主语：从"父进程没了就自杀"换成"我自己就是根"。**
 *
 * ## 从前那条规矩解决的是什么
 *
 * 壳 spawn sidecar 的年代，壳被 `SIGKILL`、被系统杀掉、或自己崩了的时候，`kill_sidecar`
 * 那条路一步都走不到——sidecar 就成了**孤儿**：没有窗口、没人管，却仍然听着端口、
 * 握着会话锁。实测（打包后的 `.app`）：`pkill` 掉壳之后 sidecar 活得好好的，下一次启动
 * 机器上就有两个。它比"根本没启动"更难查，因为它**看起来一切正常**：握着的会话锁
 * pid 是活的，存活性判定判不出来。
 *
 * 于是当时的解法是盯着父进程，它没了就收场。
 *
 * ## 为什么现在必须反过来
 *
 * daemon 化之后（`topos-automation` §2.1）壳不再 spawn 它：后台服务要在关掉应用之后
 * 继续把定时任务跑完，**壳退出时它必须活下来**。那条"父没了就自杀"的规矩此刻的效果
 * 恰好是"用户一关窗口，今晚的定时任务全部不执行"，而且没有任何一处会说。
 *
 * 原来那个孤儿形态没有消失，只是**换了认领人**：它现在由心跳判据认领
 * （`src/health/`——pid 活着一个字的分量都没有，判据落在两个时刻上）。这件事必须由
 * 别人接走，否则这一刀就是纯粹的减法。
 *
 * ## 于是"活下来"具体要挡住两条真实的死法
 *
 *  1. **SIGHUP**——起它的那个 shell / 会话首进程一没，本进程收到 SIGHUP，
 *     而 Node 对它的默认处置是**终止**。这一条在按需拉起（`on-demand`）那条路上必然踩到。
 *  2. **stdout / stderr 上的 EPIPE**——壳死了，管道的读端跟着关；下一次往里写就是一个
 *     **没有监听者**的 `'error'`，Node 22 对此的反应是把进程干掉。而后台服务这一路上
 *     写 stderr 的地方一个都没少（强制接管留痕、交还锁失败、监听出错）。
 *
 * 两条都不是理论：前者是 POSIX 的规定动作，后者是本包 `listen.ts` 里那条 socket
 * `'error'` 注释描述过的同一个形态换了个流。
 */
import { execFileSync } from 'node:child_process';
import { closeSync, constants, mkdtempSync, openSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { exitWhenParentPipeCloses, fdHasPeer, outliveParent } from '@/parent-watchdog.js';

/** 等一个条件成立。**不许"睡 N 毫秒然后直接断言"**（`rules/coding-standards.md`）。 */
async function waitFor(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 5_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

function epipe(): NodeJS.ErrnoException {
  return Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
}

describe('壳没了，后台服务必须活下来', () => {
  it('SIGHUP 不再把本进程带走', async () => {
    const notices: string[] = [];
    const before = process.listeners('SIGHUP').length;
    const restore = outliveParent([], { onNotice: (line) => notices.push(line) });
    try {
      expect(process.listeners('SIGHUP').length).toBe(before + 1);

      // 真的给自己发一个：没装处理器时 Node 的默认处置是终止本进程，
      // 那样这条用例会以"测试进程没了"的形态红——而那正是要防的事。
      process.kill(process.pid, 'SIGHUP');
      await waitFor('SIGHUP 留痕', () => notices.length > 0);

      expect(notices).toHaveLength(1);
    } finally {
      restore();
    }
    // 撤销要撤干净：撤不掉等于把信号永久劫持，而下一个装上来的人会串成一条链。
    expect(process.listeners('SIGHUP').length).toBe(before);
  });

  it('输出流上的 EPIPE 不再把本进程带走', () => {
    const notices: string[] = [];
    const stdout = new PassThrough();
    const restore = outliveParent([], {
      streams: [stdout],
      onNotice: (line) => notices.push(line),
    });
    try {
      /*
       * 没有监听者的 `'error'` 会被 EventEmitter 抛出去——`emit` 当场抛，
       * 因此"不抛"这件事在这里是断言得出来的，不必真去造一根断掉的管子。
       */
      expect(() => stdout.emit('error', epipe())).not.toThrow();
      expect(notices).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it('同一条流只留一次痕——缺省出口就在 stderr 上，留第二次就是个死循环', () => {
    const notices: string[] = [];
    const stderr = new PassThrough();
    const restore = outliveParent([], {
      streams: [stderr],
      onNotice: (line) => notices.push(line),
    });
    try {
      stderr.emit('error', epipe());
      stderr.emit('error', epipe());
      stderr.emit('error', epipe());

      expect(notices).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it('撤销之后流上的错误恢复原状——不许留一个永久劫持', () => {
    const stdout = new PassThrough();
    const restore = outliveParent([], { streams: [stdout], onNotice: () => undefined });
    restore();

    expect(() => stdout.emit('error', epipe())).toThrow();
  });

  it('EPIPE 之外的流错误照样接住——一条写不出去的输出流不该打死服务', () => {
    const notices: string[] = [];
    const stderr = new PassThrough();
    const restore = outliveParent([], {
      streams: [stderr],
      onNotice: (line) => notices.push(line),
    });
    try {
      const enospc = Object.assign(new Error('no space left'), { code: 'ENOSPC' });

      expect(() => stderr.emit('error', enospc)).not.toThrow();
      expect(notices).toHaveLength(1);
    } finally {
      restore();
    }
  });
});

/**
 * **另一个方向的那根管子：stdin 的 EOF。**
 *
 * `outliveParent` 挡的是 stdout / stderr 上的 EPIPE——"写出去没人收"。这里认的是
 * stdin 上的 EOF——"没人再写进来"。两个方向、两根管子，不冲突：前者仍然要，
 * `topos daemon start` 起的那份仍然得活过起它的那个 shell。
 *
 * 这一支替掉的是 `--parent-pid` 加轮询那一套：EOF 是内核送来的事实，不是推断，
 * 也不必依赖 `isProcessAlive`——那一位自陈的局限（pid 被系统回收）恰好落在
 * "机器重启之后"这个最需要判准的场景上。
 */
describe('壳被强杀时，stdin 的 EOF 是第二重保险', () => {
  it('另一头有人而写端关了，就收场', async () => {
    const stdin = new PassThrough();
    let closed = 0;
    const revoke = exitWhenParentPipeCloses(() => (closed += 1), {
      input: stdin,
      hasPeer: () => true,
      onNotice: () => undefined,
    });
    try {
      stdin.end();
      await waitFor('EOF 触发收场', () => closed > 0);

      expect(closed).toBe(1);
    } finally {
      revoke();
    }
  });

  /**
   * **本轮最容易写错的一行。**
   *
   * `topos daemon start` 那一路上 stdin 的另一头没有人（终端里是 TTY，开机自启那一路
   * 是 `/dev/null`），而**这两种读到的都是立即 EOF**。少了这个条件，那条路上的后台
   * 服务会在起来的那一刻当场自杀，且没有任何一处说得出为什么。
   */
  it('另一头没人就一个监听器都不装——EOF 不算数', async () => {
    const stdin = new PassThrough();
    let closed = 0;
    const before = stdin.listenerCount('end');
    const revoke = exitWhenParentPipeCloses(() => (closed += 1), {
      input: stdin,
      hasPeer: () => false,
      onNotice: () => undefined,
    });
    try {
      expect(stdin.listenerCount('end')).toBe(before);

      stdin.end();
      stdin.resume();
      await new Promise((resolve) => {
        stdin.on('end', resolve);
      });

      expect(closed).toBe(0);
    } finally {
      revoke();
    }
  });

  it('撤销之后 EOF 不再触发——不许留一个永久劫持', async () => {
    const stdin = new PassThrough();
    let closed = 0;
    const revoke = exitWhenParentPipeCloses(() => (closed += 1), {
      input: stdin,
      hasPeer: () => true,
      onNotice: () => undefined,
    });
    revoke();
    stdin.end();
    stdin.resume();
    await new Promise((resolve) => {
      stdin.on('end', resolve);
    });

    expect(closed).toBe(0);
  });

  it('只收场一次：EOF 之后管子上再出别的动静也不重复', async () => {
    const stdin = new PassThrough();
    let closed = 0;
    const revoke = exitWhenParentPipeCloses(() => (closed += 1), {
      input: stdin,
      hasPeer: () => true,
      onNotice: () => undefined,
    });
    try {
      stdin.end();
      await waitFor('EOF 触发收场', () => closed > 0);
      stdin.emit('close');
      stdin.emit('error', epipe());

      expect(closed).toBe(1);
    } finally {
      revoke();
    }
  });
});

/**
 * **"另一头是不是握在某个进程手里"这一问落在 `fstat` 上。**
 *
 * 各种形态的判定结果就是这条判据存在的全部理由：壳拉起来的那一路是管道
 * （Rust 的 `Stdio::piped()`），`topos daemon start` 那一路不是（终端 TTY 或
 * `/dev/null`，两者都是字符设备）。`fstat` 是内核给的答案，而"父进程还在不在"是推断。
 *
 * **套接字那一档在这里造不出来，它由真进程那条用例守着**
 * （`daemon-stdin-shutdown.test.ts` 的"写端关闭之后同样走完整收场"）：Node 在 POSIX
 * 上给子进程开的"管子"是 `socketpair(2)` 而不是 `pipe(2)`，于是所有 Node 起进程的
 * 用例里 fd 0 都是 `S_IFSOCK`。只认 `isFIFO` 的那一版在那条用例上当场红——
 * 而它在产线（Rust 那一路）是对的，属于最坏的那种分叉。
 */
describe('另一头是不是握在某个进程手里', () => {
  const posix = process.platform !== 'win32';

  it.runIf(posix)('真管道判是', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'topos-fifo-'));
    const fifo = path.join(dir, 'p');
    // Node 造不出一个具名管道，而这一问要的正是一个真的：`mkfifo` 与
    // `Stdio::piped()` 在 `fstat` 眼里是同一种东西（`S_IFIFO`）。
    execFileSync('mkfifo', [fifo]);
    // 读端单开会阻塞到有人写；`O_RDWR` 自己当写端，于是不必再起一个进程。
    const fd = openSync(fifo, constants.O_RDWR);
    try {
      expect(fdHasPeer(fd)).toBe(true);
    } finally {
      closeSync(fd);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(posix)('`/dev/null` 判否——那正是 `topos daemon start` 那一路上的形态', () => {
    const fd = openSync('/dev/null', constants.O_RDONLY);
    try {
      expect(fdHasPeer(fd)).toBe(false);
    } finally {
      closeSync(fd);
    }
  });

  it('普通文件判否', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'topos-fifo-'));
    const file = path.join(dir, 'f');
    const fd = openSync(file, 'w+');
    try {
      expect(fdHasPeer(fd)).toBe(false);
    } finally {
      closeSync(fd);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** 问不出来就当不是：**不许猜**。猜错的那一侧是"当场自杀"。 */
  it('问不出来就当不是', () => {
    expect(fdHasPeer(-1)).toBe(false);
  });
});

describe('`--parent-pid` 从自杀开关降格成"谁起的我"', () => {
  it('给了就留一行痕，且**不装任何看门狗**', async () => {
    const notices: string[] = [];
    const restore = outliveParent(['--home', '/x', '--parent-pid', '4321'], {
      streams: [],
      onNotice: (line) => notices.push(line),
    });
    try {
      await waitFor('启动留痕', () => notices.length > 0);

      // 那一行里要有那个号：否则"机器上有两个后台服务，各自是谁起的"事后无从回答。
      expect(notices[0]).toContain('4321');
    } finally {
      restore();
    }
  });

  it('没给就一行都不留——手工从终端起的那份不该多出一行噪声', () => {
    const notices: string[] = [];
    const restore = outliveParent(['--home', '/x'], {
      streams: [],
      onNotice: (line) => notices.push(line),
    });
    try {
      expect(notices).toEqual([]);
    } finally {
      restore();
    }
  });

  it('给了个不像数字的东西，当没给——**不许猜**', () => {
    const notices: string[] = [];
    const restore = outliveParent(['--parent-pid', '0'], {
      streams: [],
      onNotice: (line) => notices.push(line),
    });
    try {
      // 非正数在 POSIX 里有特殊含义（进程组／一切），当没给处置。
      expect(notices).toEqual([]);
    } finally {
      restore();
    }
  });
});
