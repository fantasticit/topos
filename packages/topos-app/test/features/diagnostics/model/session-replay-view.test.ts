/**
 * 回放的**派生那一层**（`SessionReplay` → 界面认得的形状）。
 *
 * 这一层守三件事，各自都能单独被证伪：
 *
 *  1. **措辞表全量、无兜底**——core 那边加一档，这里编译当场红；运行时也不许漏出英文码。
 *  2. **缺席不是零**（design D8）——没记账的运行，那个数字整个不给，不是给 0。
 *  3. **入参截断要如实说**——一次 `Write` 的入参能有上百 KB，截了就必须承认截过。
 *
 * 断言一律落在**结构**上（键集合、有没有拉丁字母、是不是 `undefined`），
 * 不落在具体那句中文上：措辞随时会改，改一次就红一片的用例没人会认真看。
 */
import type { ReplayEntry, ReplayToolCall, SessionReplayRun } from '@topos/core/observability';
import { REPLAY_ENTRY_KINDS } from '@topos/core/observability';
import { describe, expect, it } from 'vitest';

import {
  REPLAY_ENTRY_LABELS,
  SUBAGENT_STATUS_LABELS,
  TOOL_ERROR_LABELS,
  TOOL_OUTCOME_LABELS,
  TOOL_PENDING_LABEL,
  replayEntryBodyOf,
  replayEntryHasBody,
  replayEntryViewOf,
  replaySessionTitleOf,
  replayTokenTotalOf,
  toolInputViewOf,
  toolOutcomeLabelOf,
} from '@/features/diagnostics/model/session-replay-view.js';
import { durationTextOf } from '@/shared/lib/moment-text.js';

function runOf(patch: Partial<SessionReplayRun> = {}): SessionReplayRun {
  return { turns: 0, entries: [], warnings: [], ...patch };
}

function userEntry(text: string, seq = 1): ReplayEntry {
  return { kind: 'user', seq, text, attachments: 0 };
}

describe('回放条目的措辞表', () => {
  /**
   * **键集合与 core 的闭集逐字对齐。**
   *
   * 少一档时 `REPLAY_ENTRY_LABELS[kind]` 会是 `undefined`，屏幕上那一行就成了空白；
   * 多一档则说明这里自己发明了一个 core 不认的类别。两种都得当场红。
   */
  it('十档一个不少、一个不多', () => {
    expect(Object.keys(REPLAY_ENTRY_LABELS).sort()).toEqual([...REPLAY_ENTRY_KINDS].sort());
  });

  /**
   * **没有一档漏出英文码。**
   *
   * 这一条正是上一轮返工的那件事：`?? kind` 那种兜底会让新增的一档悄悄把
   * `subagent-report` 拼进中文句子里，而屏幕上那句话看着毫无破绽。判据不看具体
   * 措辞，看的是「值里有没有拉丁字母」——码全是拉丁字母，中文一个都没有。
   */
  it('每一档都是中文，一个拉丁字母都不带', () => {
    for (const kind of REPLAY_ENTRY_KINDS) {
      const label = REPLAY_ENTRY_LABELS[kind];
      expect(label === '' || /[A-Za-z]/.test(label), kind).toBe(false);
    }
  });

  /**
   * **工具结果是三态，不是两态。**
   *
   * 「调了没等到结果」（运行被掐在中途、进程崩了）与「跑完了并且报错」是两件事，
   * 而它们的下一步毫不相干。把前者折进后者，"这次运行死在哪儿"就再也读不出来了。
   */
  it('调了没结果自成一档，不与"出错"合并', () => {
    const three = [
      toolOutcomeLabelOf(undefined),
      toolOutcomeLabelOf('ok'),
      toolOutcomeLabelOf('error'),
    ];
    expect(new Set(three).size).toBe(3);
    expect(toolOutcomeLabelOf(undefined)).toBe(TOOL_PENDING_LABEL);
  });

  /** 别的几张闭集表同一条规矩：漏一档，屏幕上就是一段空白或一个英文码。 */
  it('结果、子代理状态、工具错误码三张表也全是中文', () => {
    const values = [
      ...Object.values(TOOL_OUTCOME_LABELS),
      ...Object.values(SUBAGENT_STATUS_LABELS),
      ...Object.values(TOOL_ERROR_LABELS),
    ];
    expect(values.length).toBeGreaterThan(20);
    expect(values.filter((value) => value === '' || /[A-Za-z]/.test(value))).toEqual([]);
  });
});

describe('一条条目摊成界面要的形状', () => {
  /** 每一条都带着自己的档位与那一档的中文名——`kind` 只进 `data-*`，不进正文。 */
  it('每一档都给得出中文档名，正文里不掺那个码', () => {
    const entries: readonly ReplayEntry[] = [
      { kind: 'system-prompt', seq: 1, text: 'x'.repeat(4_102) },
      { kind: 'run-tools', seq: 2, tools: [] },
      { kind: 'work', seq: 3, text: '清单', workIds: ['w1', 'w2'] },
      userEntry('调研万科发展始末', 4),
      { kind: 'assistant', seq: 5, text: '我先查一下', toolCalls: [] },
      { kind: 'compaction-summary', seq: 6, text: '摘要', replacesThroughSeq: 3 },
      {
        kind: 'subagent-report',
        seq: 7,
        text: '查完了',
        subagentId: 'sa1',
        status: 'completed',
        expert: '研究员',
      },
      { kind: 'notice', seq: 8, level: 'warn', message: '有点不对', code: 'some-code' },
      {
        kind: 'orphan-tool-result',
        seq: 9,
        callId: 'c9',
        name: 'Bash',
        outcome: 'error',
        code: 'launch-failed',
        outputChars: 12,
      },
      { kind: 'other', seq: 10, eventType: 'session.started' },
    ];
    for (const entry of entries) {
      const view = replayEntryViewOf(entry);
      expect(view.label, entry.kind).toBe(REPLAY_ENTRY_LABELS[entry.kind]);
      expect(view.detail.includes(entry.kind), entry.kind).toBe(false);
    }
  });

  /**
   * **两个码都换成中文**：`outcome` 与 `code`。
   *
   * 没主的工具结果是排障时最要紧的形态之一，它上面同时挂着这两个码——一句
   * 「Bash error launch-failed」里，用户能看懂的字一个都没有。
   */
  it('没主的工具结果说的是中文，两个码都不进正文', () => {
    const view = replayEntryViewOf({
      kind: 'orphan-tool-result',
      seq: 9,
      callId: 'c9',
      name: 'Bash',
      outcome: 'error',
      code: 'launch-failed',
      outputChars: 12,
    });
    expect(view.detail).toContain(TOOL_OUTCOME_LABELS.error);
    expect(view.detail).toContain(TOOL_ERROR_LABELS['launch-failed']);
    expect(view.detail).not.toContain('launch-failed');
  });

  /**
   * **扩展记录要说得出是谁落的哪一件事。**
   *
   * 信封的 `type` 恒等于 `extension`，十个能力块落下的记录只印它就长成同一句
   * 「未知记录类型 extension」——而其中一条（`summon.selected`）的全部意义就是
   * 给排障的人回答「这段对话中途换过人吗」，长成同一句时他一条都分不出来。
   *
   * 断言落在**那个动态值有没有流到这一行**，不在措辞上：`extType` 是投影键，
   * 印错了这一页就指不回日志现场。同时钉住"信封的名字不许顶替它"——那正是修之前
   * 的形态。
   */
  it('扩展记录印的是信封里那个类型，不是「extension」这个信封名', () => {
    const view = replayEntryViewOf({
      kind: 'other',
      seq: 11,
      eventType: 'extension',
      extType: 'summon.selected',
    });
    expect(view.detail).toContain('summon.selected');
    expect(view.detail).not.toContain('extension');
  });

  it('记忆快照回放沿用渐进披露，只把记忆正文放进可展开内容', () => {
    const first = '第一条实际采用的记忆';
    const second = '第二条实际采用的记忆';
    const entry: ReplayEntry = {
      kind: 'other',
      seq: 12,
      eventType: 'extension',
      extType: 'topos.memory.context',
      extensionPayload: {
        records: [{ text: first }, { text: second }],
        truncated: true,
        degraded: true,
      },
    };
    const view = replayEntryViewOf(entry);
    const body = replayEntryBodyOf(entry);
    const withoutTruncation = replayEntryViewOf({
      ...entry,
      extensionPayload: { ...entry.extensionPayload, truncated: false },
    });
    const truncatedOnly = replayEntryViewOf({
      ...entry,
      extensionPayload: { ...entry.extensionPayload, degraded: false },
    });
    const normal = replayEntryViewOf({
      ...entry,
      extensionPayload: { ...entry.extensionPayload, truncated: false, degraded: false },
    });

    expect(view.label).not.toBe(REPLAY_ENTRY_LABELS.other);
    expect(view.detail).toContain('2');
    expect(view.detail).toBe(withoutTruncation.detail);
    expect(truncatedOnly.detail).toBe(normal.detail);
    expect(view.detail).not.toMatch(
      /\b(?:m1|m2|workspace|user|model|lexical|always|embedding-timeout)\b/u,
    );
    expect(replayEntryHasBody(entry)).toBe(true);
    expect(body?.text).toBe(`${first}\n\n${second}`);
  });

  /** 没有信封的那些（`session.started` 一类）一个字没变：仍然原样印事件类型。 */
  it('不是扩展的那些仍然原样印事件类型', () => {
    const view = replayEntryViewOf({ kind: 'other', seq: 12, eventType: 'session.forked' });
    expect(view.detail).toContain('session.forked');
  });

  /** 助手只调工具不说话是常态：**那时也得有话说**，不能给一行空白。 */
  it('助手没说话时也给得出一句交代，工具调用原样带出来', () => {
    const call: ReplayToolCall = { callId: 'c1', name: 'Bash', seq: 5, outcome: 'ok' };
    const view = replayEntryViewOf({ kind: 'assistant', seq: 5, toolCalls: [call] });
    expect(view.detail).not.toBe('');
    expect(view.toolCalls).toEqual([call]);
  });
});

describe('会话的标题从第一条用户条目取', () => {
  /** `HostSession` 上没有标题，唯一的来源就是用户自己说的第一句话。 */
  it('取第一条用户条目，跨运行也照取', () => {
    const title = replaySessionTitleOf({
      events: 9,
      runs: [
        runOf({ entries: [{ kind: 'system-prompt', seq: 1, text: 'sys' }] }),
        runOf({ entries: [userEntry('调研万科发展始末', 2), userEntry('再查一件事', 3)] }),
      ],
    });
    expect(title).toBe('调研万科发展始末');
  });

  /**
   * **一条用户条目都没有时缺席，不编一个。**
   *
   * 编一个「未命名会话」出来的下场是：一份日志坏到只剩系统提示词，与一份正常但
   * 用户还没说话的会话，在列表里长得一模一样。
   */
  it('一条用户条目都没有时给不出标题', () => {
    const title = replaySessionTitleOf({
      events: 1,
      runs: [runOf({ entries: [{ kind: 'other', seq: 1, eventType: 'session.started' }] })],
    });
    expect(title).toBeUndefined();
  });
});

describe('D8：缺席不是零', () => {
  /** 没记账的运行，那个数字**整个给不出来**——摆一个 0 是在断言「一个 token 都没烧」。 */
  it('没有记账时 token 合计缺席，不是 0', () => {
    expect(replayTokenTotalOf(runOf())).toBeUndefined();
    expect(
      replayTokenTotalOf(
        runOf({
          tokens: {
            runs: 1,
            inputTokens: 300,
            outputTokens: 100,
            cacheReadTokens: 40,
            cacheWriteTokens: 0,
          },
        }),
      ),
    ).toBe(440);
  });

  /** 真的烧了 0 个 token 的运行**照样给 0**：那是一个事实，不是缺失。 */
  it('记了账但全是零时给的是 0，不是缺席', () => {
    expect(
      replayTokenTotalOf(
        runOf({
          tokens: {
            runs: 1,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        }),
      ),
    ).toBe(0);
  });
});

describe('耗时说成人话', () => {
  it('毫秒、秒、分钟各走各的档，都不带拉丁字母', () => {
    const texts = [durationTextOf(420), durationTextOf(10_600), durationTextOf(185_000)];
    expect(new Set(texts).size).toBe(3);
    expect(texts.filter((text) => /[A-Za-z]/.test(text))).toEqual([]);
  });

  it('超过一小时后改用小时与分钟，不继续累计分钟', () => {
    expect(durationTextOf(76 * 60_000)).toBe('1 小时 16 分');
  });

  it('小时边界按整秒进位，且分钟档不会出现 60 秒', () => {
    expect([
      durationTextOf(3_599_400),
      durationTextOf(3_599_500),
      durationTextOf(3_600_000),
      durationTextOf(3_601_000),
      durationTextOf(185_499),
    ]).toEqual(['59 分 59 秒', '1 小时', '1 小时', '1 小时 1 秒', '3 分 5 秒']);
  });
});

describe('长入参：截了就要承认截过', () => {
  /**
   * 一次 `Write` 调用的入参能有上百 KB。**摆全会把界面顶垮，偷偷截掉更糟**——
   * 用户以为自己读到的是全部，而排障恰恰要看被截掉的那一半在不在。
   */
  it('超长入参标出被截过，并说得出原本有多长', () => {
    const call: ReplayToolCall = {
      callId: 'c1',
      name: 'Write',
      seq: 2,
      input: { path: 'a.txt', content: 'x'.repeat(120_000) },
    };
    const view = toolInputViewOf(call, 600);
    expect(view?.truncated).toBe(true);
    expect(view?.text.length).toBeLessThanOrEqual(600);
    expect(view?.chars).toBeGreaterThan(120_000);
  });

  it('短入参原样摆出来，不标截断', () => {
    const view = toolInputViewOf({ callId: 'c1', name: 'Read', seq: 2, input: { path: 'a.txt' } });
    expect(view?.truncated).toBe(false);
    expect(view?.text).toContain('a.txt');
  });

  /** 模型吐出的坏 JSON **也要看得见**：它正是「这次调用为什么没结果」的答案。 */
  it('坏掉的入参照样摆出来，并标明它没解析成', () => {
    const view = toolInputViewOf({
      callId: 'c1',
      name: 'Bash',
      seq: 2,
      malformedInput: '{"command": ',
    });
    expect(view?.malformed).toBe(true);
    expect(view?.text).toContain('{"command": ');
  });

  /** 一个入参都没带的调用**没有可展开的东西**：给一个空折叠区只是碍事。 */
  it('没带入参时整个给不出来', () => {
    expect(toolInputViewOf({ callId: 'c1', name: 'Read', seq: 2 })).toBeUndefined();
  });
});

describe('presented 条目（G2 / U5）', () => {
  const entry = (display: Extract<ReplayEntry, { kind: 'presented' }>['display']): ReplayEntry => ({
    seq: 7,
    kind: 'presented',
    eventType: 'extension',
    extType: 'plugin.p_eA.card',
    owner: 'p_eA',
    display,
  });

  it('标签取描述的 tag，说明一行取标题 · 摘要 · 状态，正文只取文本块', () => {
    const presented = entry({
      title: '合成卡片',
      tag: '合成',
      summary: '三项',
      state: '完成',
      blocks: [
        { kind: 'text', text: '第一段' },
        { kind: 'fields', fields: [{ key: 'k', value: 'v' }] },
        { kind: 'text', text: '第二段' },
      ],
    });

    expect(replayEntryViewOf(presented)).toMatchObject({
      kind: 'presented',
      label: '合成',
      detail: '合成卡片 · 三项 · 完成',
    });
    expect(replayEntryHasBody(presented)).toBe(true);
    expect(replayEntryBodyOf(presented)?.text).toBe('第一段\n\n第二段');
  });

  it('没有 tag 时退回这一档的通用标签；没有文本块就没有展开区', () => {
    const presented = entry({ title: '合成卡片' });

    expect(replayEntryViewOf(presented).label).toBe(REPLAY_ENTRY_LABELS.presented);
    expect(replayEntryHasBody(presented)).toBe(false);
    expect(replayEntryBodyOf(presented)).toBeUndefined();
  });
});
