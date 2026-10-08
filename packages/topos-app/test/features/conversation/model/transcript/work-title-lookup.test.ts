/**
 * **工作项标识 → 标题的回查，在成员报告之后仍然给标题。**
 *
 * ## 这条是被一次复审逼出来的
 *
 * `workTitleOf` 原来返回 `row.preview`。而成员 / 子代理卡的 `preview` 是**双职**的：
 * 起手那一帧是任务，收到报告之后换成结论——那是卡片正确的行为，用户此刻要看的正是
 * "它得出了什么"。可回查要的是标题，于是一条已报告的成员项会把整段结论当标题交出去。
 * 探针实测取到的是：
 *
 * ```
 * "结论：三条，其一……其二……其三……"
 * ```
 *
 * 这个函数有两个消费者，两个都会把结果**原样印到屏幕上**：`transcript-model.ts` 喂给
 * 工具卡摘要的 `workTitle`，以及 `TaskListCard.tsx` 受阻标签里的「等待「…」」。
 *
 * ## 为什么当时没红
 *
 * 工具卡那一侧拿的是全量 `rows`，本来就够得着成员行；清单卡那一侧今天只拿得到同类
 * 连续行（全是任务行），**碰巧**躲开了。躲开是调用方给的，不是函数自己成立——而
 * `openspec/changes/topos-team-activity/tasks.md` 记的下一步正是「把全量 `rows` 传下去」。
 *
 * ## 判据钉在真实帧序上，不手工构造行
 *
 * 手工拼一个带 `workTitle` 的 `GuiRow` 等于先假设那个字段已经被正确填上——那正是要
 * 证明的事。这里一律走 `applyFrame`：投影哪一支忘了另存标题，这里就红。
 */
import { describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { workTitleOf } from '@/features/conversation/model/transcript/transcript-work.js';
import type { ServerFrame } from '@topos/core/protocol';
import { unknownAgentEvent } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

function event(seq: number, body: object): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
}

function feed(frames: readonly ServerFrame[]): readonly GuiRow[] {
  return frames.reduce(applyFrame, emptyTranscript()).rows;
}

const TITLE = '把协议闸门核一遍';
const CONCLUSION = '结论：三条，其一协议闸门只接在工具面，其二收尾那条路不过闸，其三……';

const MEMBER_STARTED = event(2, {
  type: 'member.started',
  member: '阿岚',
  workItemId: 'wi-9f3c21',
  expert: 'researcher',
  task: TITLE,
});

const MEMBER_REPORT = event(3, {
  type: 'member.report',
  member: '阿岚',
  workItemId: 'wi-9f3c21',
  status: 'completed',
  summary: CONCLUSION,
});

describe('工作项标题回查', () => {
  it('成员报告之后，回查到的仍是它领的那件活', () => {
    const rows = feed([
      event(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [
            { id: 'wi-9f3c21', title: TITLE, status: 'in_progress', assignee: 'topos.team.member' },
          ],
        }),
      ),
      MEMBER_STARTED,
      MEMBER_REPORT,
    ]);

    expect(workTitleOf(rows, 'wi-9f3c21')).toBe(TITLE);
  });

  /**
   * **同一份数据的另一头**：结论确实上了屏，只是没顶替标题。少了这一条，
   * 把报告那一支整个删掉也能让上一条变绿——而那会让成员卡永远停在"领了什么活"。
   */
  it('结论仍然照旧显示在那张卡上', () => {
    const rows = feed([MEMBER_STARTED, MEMBER_REPORT]);

    expect(rows.find((row) => row.kind === 'member')?.preview).toBe(CONCLUSION);
  });

  /**
   * **报告先到、起手后到——`workTitle` 不跟着 `settled` 那道闸走的全部理由。**
   *
   * 断线续传的消费者真的会先看到报告（协议让三帧都带定位信息正是为了这件事）。
   * 那一刻这一行已经是终态，`preview` 该留住结论——`settled` 那道闸管的就是它。
   * 但标题**只有起手那一帧说得出**：跟着一起跳过，这一行就永远没有标题。
   *
   * 上面几条只喂正常次序，守不住这半条：把 `workTitle` 也塞进 `settled` 闸之后，
   * 全包 1932 条一条都不红（复审实测）。这一条是它唯一的守护者。
   */
  it('续传先看到报告、后看到起手时，标题仍然记得下来', () => {
    const rows = feed([MEMBER_REPORT, MEMBER_STARTED]);

    expect(workTitleOf(rows, 'wi-9f3c21')).toBe(TITLE);
  });

  /**
   * **同一个次序的另一头**：结论没有被迟到的起手帧打回"领了什么活"。
   *
   * **如实说：这一条不是那件事的唯一守护者，甚至不是第一个。**
   * `transcript-member.test.ts` 的「结论先到、开始帧后到时，终态与结论都留着」早就在守它
   * （远早于本 change）——拆掉 `preview` 的 `settled` 闸，全包红的是两条，不是一条。
   * 留着它是为了在同一处把这个次序的两头摆齐：读的人看见"标题记下来了"，紧接着就该
   * 问"那结论呢"。**它买的是可读性，不是覆盖率**，别把它算进新增守护里。
   */
  it('迟到的起手帧不会把已经到手的结论顶掉', () => {
    const rows = feed([MEMBER_REPORT, MEMBER_STARTED]);

    expect(rows.find((row) => row.kind === 'member')?.preview).toBe(CONCLUSION);
  });

  it('子代理报告之后同样给标题', () => {
    const rows = feed([
      event(1, { type: 'subagent.started', id: 'sa1', expert: 'researcher', task: TITLE }),
      event(2, { type: 'subagent.report', id: 'sa1', status: 'completed', summary: CONCLUSION }),
    ]);

    expect(workTitleOf(rows, 'sa1')).toBe(TITLE);
  });

  /**
   * **任务行没有另存那一份，回查落回 `preview`——那本来就是它的标题。**
   * 去掉这条兜底的话，`self` / `job` / `user` 那几档一个标题都查不出来。
   */
  it('自己做的项照旧查得到标题', () => {
    const rows = feed([
      event(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [{ id: 'w1', title: '记一笔', status: 'in_progress', assignee: 'self' }],
        }),
      ),
    ]);

    expect(workTitleOf(rows, 'w1')).toBe('记一笔');
  });

  it('这一刻还没有那一行时回 undefined，由调用方决定怎么降级', () => {
    expect(workTitleOf(feed([]), 'wi-9f3c21')).toBeUndefined();
  });
});
