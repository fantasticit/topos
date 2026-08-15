/**
 * 真端点上的一场**多轮**对话（tasks 5.1）。
 *
 * ## 它验的是什么
 *
 * 只有真端点能验的那三件事：
 *
 *  1. **上下文真的在轮次之间延续**——第二轮问"我刚才说的那个词"，模型答得出来。
 *     替身端点验不了这一条：假模型答什么是我们自己写的。
 *  2. **斜杠命令在真会话上可用**，且不进模型历史。
 *  3. **长会话不卡顿**——逐轮记下墙钟耗时，末轮不该比首轮慢一个量级。
 *     历史在变长，端点侧的耗时自然会涨；这里卡的是**本端**的开销别随轮数爆炸。
 *
 * ## 与默认套件的关系
 *
 * 同 `endpoint.test.ts`：**不进默认套件**（要花钱、要联网，端点会不可达），
 * 缺凭证自动跳过，但**跳过这件事必须被报出来**——本文件同样有一条恒跑的守门用例。
 *
 * ## 凭证
 *
 * 端点地址、模型名、凭证全部从环境读，**只用不看**：断言落在"上下文延续没有""
 * 轮数对不对"上，一个字节都不进断言与输出。
 */
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { ENV_KEYS } from '@/commands/config.js';
import { openReplSession } from '@/commands/repl-session.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { runReplLoop } from '@/repl/loop.js';
import type { ReadLine } from '@/repl/types.js';
import type { ViewEvent } from '@/render/types.js';

const REQUIRED = [ENV_KEYS.baseUrl, ENV_KEYS.apiKey, ENV_KEYS.model] as const;
const missing = REQUIRED.filter((key) => (process.env[key] ?? '').trim() === '');
const LIVE = missing.length === 0;
const SKIP_REASON = LIVE ? '' : `缺少 ${missing.join('、')}`;

/** 真跑过的证据。**恒跑的守门用例靠它判断这条链到底走没走。** */
const evidence: string[] = [];

/** 第一轮交代、第二轮追问的那个词。**不是通用词**，模型编不出来。 */
const SECRET = '紫水晶七号';

const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-live-repl-')));

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

afterAll(() => {
  if (LIVE && evidence.length === 0) {
    throw new Error(
      '凭证齐全却一条观测都没留下：这条链根本没走完，不许当作"跑过了"。' +
        '端点不可达时请如实报告，不要把失败读成跳过。',
    );
  }
});

function scripted(lines: readonly string[]): ReadLine {
  let cursor = 0;
  return async () => {
    const line = lines[cursor];
    cursor += 1;
    return line;
  };
}

describe('多轮冒烟守门（恒跑）', () => {
  it('要么留下了真跑的观测，要么点名缺了哪几项——没有第三种', () => {
    expect(SKIP_REASON).toBe(LIVE ? '' : `缺少 ${missing.join('、')}`);
    expect(LIVE || evidence.length === 0).toBe(true);
  });
});

describe.runIf(LIVE)('真端点上的持续会话', () => {
  it('三轮对话：上下文延续、斜杠命令可用、耗时不随轮数爆炸', async () => {
    const env = {
      ...process.env,
      [ENV_KEYS.home]: home,
      [ENV_KEYS.workspace]: 'live-repl',
      TOPOS_ASCII: '1',
    };
    const session = await openReplSession({ env, sessionId: `live-repl-${Date.now()}` });
    const answers: string[] = [];
    const outcomes: string[] = [];
    const turnMs: number[] = [];
    let turnStartedAt = 0;

    const collect = (event: ViewEvent): void => {
      if (event.kind === 'text' && event.channel === 'answer') {
        answers.push(event.text);
      }
      if (event.kind === 'run-finished') {
        outcomes.push(event.outcome);
      }
    };

    try {
      const code = await runReplLoop({
        io: { out: () => undefined, err: () => undefined },
        readLine: scripted([
          `记住这个代号：${SECRET}。只回一个"好"。`,
          '/model',
          '我刚才让你记住的代号是什么？只回代号本身。',
          '把它倒过来念一遍。',
        ]),
        session,
        maxTurns: 4,
        onEvent: collect,
        onTurnStart: () => {
          turnStartedAt = Date.now();
        },
        onTurnEnd: () => {
          turnMs.push(Date.now() - turnStartedAt);
        },
      });

      evidence.push('repl');
      expect(code).toBe(EXIT_CODES.OK);
      // 斜杠命令不起运行：三句话，三轮。
      expect(outcomes).toHaveLength(3);
      expect(outcomes.every((each) => each === 'ok')).toBe(true);
      // **上下文确实延续**：第二轮答得出第一轮交代的代号。
      expect(answers.join('')).toContain(SECRET);
      // 本端开销不随轮数爆炸：末轮不该比首轮慢一个量级。
      const first = turnMs[0] ?? 0;
      const last = turnMs[turnMs.length - 1] ?? 0;
      expect(last).toBeLessThan(first * 10 + 30_000);
      // 会话与工作区跨轮复用，三轮的运行上下文一个不剩地释放了。
      expect(session.ledger.sessionsOpened).toBe(1);
      expect(session.ledger.runsOpened).toBe(3);
      expect(session.ledger.runsReleased).toBe(3);
    } finally {
      session.dispose();
    }
  }, 300_000);
});
