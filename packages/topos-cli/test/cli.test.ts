/**
 * 进程入口与退出码表（design D6）。
 *
 * 退出码在这个阶段就上锁，是因为**它是对外契约**：评测脚本靠码 3 与码 0 的区分
 * 来判负。哪怕命令面还没接上，这张表的形状也不该等到那时候才定。
 */
import { describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { EXIT_CODES, isSuccessExit } from '@/exit-codes.js';
import { CLI_VERSION, runtimeFacts } from '@/version.js';

/** 配好端点的环境：**否则拦下来的是"没配端点"，测不到"没有输入端"那一条**。 */
const ENDPOINT_ENV = {
  TOPOS_MODEL_BASE_URL: 'http://127.0.0.1:11434/v1',
  TOPOS_MODEL_API_KEY: 'test-key',
  TOPOS_MODEL: 'test-model',
} as const;

function capture(): {
  io: { out: (t: string) => void; err: (t: string) => void };
  out: string[];
  err: string[];
} {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, out, err };
}

describe('退出码表', () => {
  it('六个码各自独立，没有两个含义共用一个数字', () => {
    const codes = Object.values(EXIT_CODES);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('达到最大轮数不是 0：伪成功必须能被脚本判负', () => {
    expect(EXIT_CODES.MAX_TURNS).not.toBe(EXIT_CODES.OK);
    expect(isSuccessExit(EXIT_CODES.MAX_TURNS)).toBe(false);
  });

  it('沙箱不可用有专属码，与一般运行错误区分', () => {
    expect(EXIT_CODES.SANDBOX_UNAVAILABLE).not.toBe(EXIT_CODES.ERROR);
  });

  it('只有 0 表示成功', () => {
    expect(Object.values(EXIT_CODES).filter(isSuccessExit)).toEqual([EXIT_CODES.OK]);
  });

  it('码值与 design D6 的表逐一对齐', () => {
    expect(EXIT_CODES).toEqual({
      OK: 0,
      ERROR: 1,
      USAGE: 2,
      MAX_TURNS: 3,
      INTERRUPTED: 4,
      SANDBOX_UNAVAILABLE: 5,
    });
  });
});

/**
 * 入口是 async 的：分派要碰环境、文件与网络。参数错误仍在 `parseArgs` 这一步落定，
 * 因此「码 2 表示未发起任何模型调用」依旧是结构性成立的，与同步/异步无关。
 */
describe('命令行入口', () => {
  it('--version 打印版本并以 0 结束', async () => {
    const { io, out } = capture();
    await expect(runCli(['--version'], io)).resolves.toBe(EXIT_CODES.OK);
    expect(out).toEqual([CLI_VERSION]);
  });

  it('--help 打印用法，且用法里含退出码表', async () => {
    const { io, out } = capture();

    await expect(runCli(['--help'], io)).resolves.toBe(EXIT_CODES.OK);

    expect(out).toHaveLength(1);
    // 码 3 与码 0 的区分是对外契约，用法里必须写着它。
    expect(out[0]).toContain('3');
  });

  /**
   * **裸 `topos` 不再打用法**：它是持续会话的入口。
   *
   * 这条替掉的那一条锁的是「无参数 ≡ --help」，而那是被早期默认行为反推出来的
   * 形状，不是对外契约。用法那一半原样保留在上面一条里；这里补的是它从没验过的
   * 另一半——**没有输入端时不许假装能对话**：既不能进一个永远等不到回车的会话，
   * 也不能以码 0 收场让脚本以为跑过了。
   */
  it('裸 topos 没有交互终端时以非零码收场，并说清缺的是什么', async () => {
    const { io, out, err } = capture();

    const code = await runCli([], io, { env: ENDPOINT_ENV, isTty: false });

    expect(code).not.toBe(EXIT_CODES.OK);
    expect(out).toEqual([]);
    expect(err.join('')).toContain('--interactive');
  });

  it('未知参数返回码 2（参数错误），且提示走标准错误而不是标准输出', async () => {
    const { io, out, err } = capture();
    await expect(runCli(['--nope'], io)).resolves.toBe(EXIT_CODES.USAGE);
    expect(out).toEqual([]);
    expect(err.join('')).toContain('--nope');
  });

  it('未知子命令不冒充成功——它走的是参数错误这条路', async () => {
    const { io } = capture();
    await expect(runCli(['definitely-not-a-command'], io)).resolves.toBe(EXIT_CODES.USAGE);
  });
});

describe('运行时事实', () => {
  it('报出版本、Node 版本与平台，供现场导出与自检使用', () => {
    const facts = runtimeFacts();
    expect(facts).toEqual({
      cliVersion: CLI_VERSION,
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    });
  });
});
