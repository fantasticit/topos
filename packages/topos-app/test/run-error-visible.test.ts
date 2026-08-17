/**
 * **一次运行以失败收场，屏幕上必须看得出来。**
 *
 * `run.finished` 带着 `status: 'error'` 与 `error`（`ToposError`）回来，而投影层
 * 只认 `error` / `notice` 两种事件——`run.finished` 落进兜底分支，`noticeFields`
 * 对它返回空，于是那一行没有正文、随即被 `rowHasSurface` 滤掉。
 *
 * 实测形态就是用户报的那两条：
 *
 *  - 「agent frame 报错了，页面无提示」；
 *  - Windows 上第一次 Bash 调用撞上 `sandbox-unavailable`（那台机器没有沙箱后端），
 *    分类是 `never-ran` → 必须终止运行（fail-closed，这条设计是对的），
 *    于是运行**直接终止**——而屏幕上什么都没说。
 *
 * 判据落在"这一行有没有正文、正文里有没有那个码"上：码是排障的起点，
 * 而 `TOOL_EXECUTION_IMPOSSIBLE` 与 `MODEL_CALL_FAILED` 要求的下一步完全不同。
 */
import { describe, expect, it } from 'vitest';

import { applyFrame, emptyTranscript, surfaceRows } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

function finished(status: string, error?: { code: string; message: string }): ServerFrame {
  return {
    v: 1,
    runId: 'r1',
    seq: 9,
    ts: 9,
    kind: 'event',
    event: {
      type: 'run.finished',
      status,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      ...(error === undefined ? {} : { error }),
    },
  } as unknown as ServerFrame;
}

function visible(state: ReturnType<typeof emptyTranscript>) {
  return surfaceRows(state.rows);
}

describe('运行以失败收场', () => {
  it('那句话渲染得出来，不是一片寂静', () => {
    const state = applyFrame(
      emptyTranscript(),
      finished('error', {
        code: 'TOOL_EXECUTION_IMPOSSIBLE',
        message: '有工具调用根本没能执行：沙箱在这台机器上不可用。',
      }),
    );

    const rows = visible(state);
    expect(rows.some((row) => (row.text ?? '').includes('沙箱在这台机器上不可用'))).toBe(true);
  });

  it('带着那个码——排障从它开始', () => {
    const state = applyFrame(
      emptyTranscript(),
      finished('error', { code: 'TOOL_EXECUTION_IMPOSSIBLE', message: '命令没能执行。' }),
    );

    expect(visible(state).some((row) => row.name === 'TOOL_EXECUTION_IMPOSSIBLE')).toBe(true);
  });

  it('按失败呈现，不是一条轻描淡写的提示', () => {
    const state = applyFrame(
      emptyTranscript(),
      finished('error', { code: 'MODEL_CALL_FAILED', message: '端点连不上。' }),
    );

    expect(visible(state).some((row) => row.status === 'error')).toBe(true);
  });

  it('正常收场不留痕——它不该占屏幕', () => {
    const state = applyFrame(emptyTranscript(), finished('ok'));

    expect(visible(state)).toEqual([]);
  });

  it('未完成但不算出错的那几档也要说一声（轮数耗尽、被截断）', () => {
    // core 为这几档发的是 `notice`，但 `status` 本身也得看得见：
    // 「达到最大轮数」被当成正常结束，用户会把一次没做完的运行当成做完了。
    const state = applyFrame(emptyTranscript(), finished('max_turns'));

    expect(visible(state).length).toBeGreaterThan(0);
  });
});

/**
 * **用户自己按的停止，不该换来一块黄色告示。**
 *
 * `RUN_STATUSES` 是六态，而三档投影的注释把第三档写成「其余（`max_turns` /
 * `truncated` / `unknown_stop`）」——`interrupted` 从枚举里漏了，于是它落进兜底，
 * 屏幕上多一句"这次运行没有做完"。他当然知道没做完，是他停的。
 *
 * 这正是这次改动想治的病（黄块通胀让用户学会无视整类提示）自己犯了一次。
 */
describe('用户按了停止', () => {
  it('不留一块告示——他知道自己停了什么', () => {
    const state = applyFrame(emptyTranscript(), finished('interrupted'));

    expect(visible(state)).toEqual([]);
  });

  it('轮数耗尽仍然要说——那不是用户的意思', () => {
    const state = applyFrame(emptyTranscript(), finished('max_turns'));

    expect(visible(state).length).toBeGreaterThan(0);
  });
});
