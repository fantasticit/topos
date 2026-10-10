/**
 * **重新打开一段外部 Agent 的对话，它必须还是一问一答。**
 *
 * ## 根因
 *
 * 会话重放是**一次运行**：`session/replay.ts` 只发一条 `run.started`，
 * `runId` 是 `replay-<sessionId>`，此后每一帧都打着这同一个标识。于是重放里
 * 用户说的每一句话（`REPLAY_NOTICE_CODES.user`）都共享**同一个** `runId`。
 *
 * 外部 Agent 那一侧则相反：`conversation-replay.ts` 把回复包成
 * core 的中性包裹帧并**把 `runId` 换成该轮的 `instructionId`**
 * （`presentation-frame.ts`：「呈现单独保留真实轮次，避免文件落到另一条回复」）。
 * 那是有理由的——两个外部 Agent 并发时帧会交错落盘，重放必须按轮次分开。
 *
 * 两件事撞在一起，`insertRow` 的归位就失了准：它按 `afterLastOf` 把新行插到
 * **最后一个同 `runId` 行之后**。第二句用户消息于是被拽回第一句的屁股后面，
 * 跨过了中间那条已经画好的外部回复：
 *
 * | 步骤 | runId | rows |
 * |---|---|---|
 * | 问 1 | `replay-s1` | `[问1]` |
 * | 答 1 | `instr-a` | `[问1, 答1]` |
 * | 问 2 | `replay-s1` | `[问1, **问2**, 答1]` ← 插到了答 1 之前 |
 * | 答 2 | `instr-b` | `[问1, 问2, 答1, 答2]` |
 * | 问 3 | `replay-s1` | `[问1, 问2, **问3**, 答1, 答2]` |
 *
 * 用户看到的正是这个：所有提问挤在最前面，所有回答塞在最后。
 *
 * ## 判据
 *
 * **用户说的话不属于任何一轮，它是轮次的分隔符。** 归位服务的是「迟到帧」——
 * 上一轮的成员帧在下一轮中途到达，要回到自己那一格。用户消息没有「自己那一格」，
 * 把第二句归位到第一句之后，等于断言这两句是同一轮的连续内容，而它们之间恰恰隔着
 * 一整轮的回答。
 *
 * **实时路径根本不会踩到**，而且理由比"落点恰好重合"更硬：实时的每一条用户帧各有
 * 各的运行标识（`topos-host` 的 `session-frames.ts` 里 `userTurnRunId()` 每次返回
 * 新的 `user-<uuid>`，那里的注释写着为什么必须如此），于是 `afterLastOf` **永远找不到
 * 同标识的前一行**，本次这条例外在实时是结构性的 no-op。只有整段共用一个标识的重放
 * （`history-replay.ts` 的 `replayRunIdOf(sessionId)`）才把两种标识交错铺开。
 *
 * ## 这份用例守不住的两件事
 *
 *  - ~~跨包那个字面量没有共享常量~~：包裹帧已提到协议层（core 的
 *    `runScopedReplayFrame` / `runScopedReplayFrameOf`），插件封存、core 重放与这一侧共用一份。
 *  - **更靠根的修法没走**：`session-frames.ts` 明写「另造一种形状等于让同一件事在实时
 *    与回放两条路上长得不一样，而那正是这个缺陷当初的来源」——按那句话，真正的修法是
 *    给重放的每一条用户轮也各发一个运行标识，让两条路形状一致。本次选了窄的那条
 *    （改插入规则），风险与变更面都更小，但**根因只是被绕开了，没有被消除**。
 */
import { describe, expect, it } from 'vitest';
import {
  createServerJournal,
  REPLAY_NOTICE_CODES,
  runScopedReplayFrame,
  unknownAgentEvent,
} from '@topos/core/protocol';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { pluginEventType } from '@topos/plugin-contract';
const SPEECH = pluginEventType('@fixture/speaker', 'speech');

/** 插件那一侧发的一条带署名的正文（`speech`）。 */
function said(
  fields: { agent: string; messageId: string; text: string } & Record<string, unknown>,
) {
  const { agent, ...speech } = fields;
  return unknownAgentEvent(SPEECH, {
    type: SPEECH,
    speech: { ...speech, speaker: { name: agent } },
  });
}

/** 整段重放是**一次**运行：一个 journal、一个 runId、seq 连续递增。 */
const journal = () => createServerJournal({ runId: 'replay-s1' });

function askedFrame(log: ReturnType<typeof journal>, text: string) {
  return log.event({
    type: 'notice',
    level: 'info',
    code: REPLAY_NOTICE_CODES.user,
    message: text,
  });
}

/**
 * 外部 Agent 的回复：`runId` 被换成该轮的 instructionId，与重放主 run 不同。
 *
 * `messageId` 跟着正文走而不是跟着轮次走——同一轮的两条回复共用一个 `messageId`
 * 会被 `upsertNamed` 合并成一行，那时排的是内容不是行，试不出插入位置。
 */
function answeredFrame(log: ReturnType<typeof journal>, instructionId: string, text: string) {
  return log.event(
    runScopedReplayFrame(
      said({
        agent: 'Codex',
        messageId: `${instructionId}:${text}`,
        text,
        done: true,
      }),
      instructionId,
    ),
  );
}

function transcriptOf(): TranscriptState {
  const log = journal();
  let state = emptyTranscript();
  for (const frame of [
    askedFrame(log, '第一问'),
    answeredFrame(log, 'instr-a', '第一答'),
    askedFrame(log, '第二问'),
    answeredFrame(log, 'instr-b', '第二答'),
    askedFrame(log, '第三问'),
  ]) {
    state = applyFrame(state, frame);
  }
  return state;
}

describe('重放一段外部 Agent 对话', () => {
  /**
   * 断的是**整条时间线的顺序**，不是某一行在不在。只断「问 2 在答 1 之后」
   * 会让「问 3 跑到答 1 前面」这种残缺修复也能过——而用户看到的就是整条线。
   */
  it('提问与回答严格交替，不把提问全聚到前面', () => {
    const texts = transcriptOf().rows.flatMap((row) =>
      typeof row.text === 'string' && row.text !== '' ? [row.text] : [],
    );

    expect(texts).toEqual(['第一问', '第一答', '第二问', '第二答', '第三问']);
  });

  /**
   * 用户行仍然**带着**那一轮的标识：`openSegmentAt` 的 `sameRun` 靠它跨过用户行
   * 继续往回找同一轮的开放段。丢掉 runId 去换顺序，会让一段话在屏幕上碎成几十行
   * （那条纪律写在 `openSegmentAt` 的注释里）。
   */
  it('用户行仍然带着重放那一轮的标识——顺序不是靠丢掉归属换来的', () => {
    const asked = transcriptOf().rows.filter((row) => row.role === 'user');

    expect(asked).toHaveLength(3);
    expect(asked.every((row) => row.runId === 'replay-s1')).toBe(true);
  });

  /**
   * **例外只给用户行，助手行的归位一个字都不许松。**
   *
   * 这条守的是本次改动的边界。归位的本职是把上一轮的迟到帧拉回自己那一格
   * （`insertRow` 文件头：成员 / 作业比团长活得久），而本次给用户行开了个「永远追加
   * 到末尾」的口子——口子一旦被后人从 `user` 改宽到别的 role，那条本职当场失效。
   *
   * **而它此前没有用例守着**：把例外错挂到 `role === 'assistant'` 上，全仓 3387 条
   * 用例里只有本文件那条顺序断言会红，`test/integration/turn-isolation.test.tsx`
   * （`insertRow` 文件头点名的那份）一条都不红。这条补的正是那个空档。
   */
  it('助手的迟到帧仍然归位到自己那一轮，不追加到末尾', () => {
    const log = journal();
    let state = emptyTranscript();

    state = applyFrame(state, answeredFrame(log, 'instr-a', '轮一的回答'));
    state = applyFrame(state, askedFrame(log, '轮二的提问'));
    /*
     * 轮一派出去的东西比轮一活得久：这一条属于 `instr-a`，却在轮二的提问之后才到。
     * 归位把它拉回轮一那一格——**这正是 `insertRow` 存在的理由**，本次的用户行例外
     * 不许把它一起改掉。用外部消息行（`role: 'assistant'`）而不是工具行：工具行根本
     * 不带 `role`，拿它做判据的话，把例外错挂到 assistant 上也照样绿。
     */
    state = applyFrame(state, answeredFrame(log, 'instr-a', '轮一的补充'));

    expect(state.rows.map((row) => row.runId)).toEqual(['instr-a', 'instr-a', 'replay-s1']);
  });

  /**
   * 外部回复各自归各自那一轮——这条是 `presentation-frame.ts` 换 `runId` 的**目的**，
   * 修顺序不许把它一起修没了。
   */
  it('外部回复仍按各自的轮次归属', () => {
    const answered = transcriptOf().rows.filter((row) => row.speaker === 'Codex');

    expect(answered.map((row) => row.runId)).toEqual(['instr-a', 'instr-b']);
  });
});
