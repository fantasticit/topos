import { describe, expect, it } from 'vitest';

import { parseServerFrame } from '@topos/core/protocol';

import {
  applyFrame,
  emptyTranscript,
  surfaceRows,
} from '@/features/conversation/model/transcript/transcript-model.js';

/**
 * 插件事件的**线上形状**：类型带点号（`<插件标识>.<名字>`），core 不认它，
 * 于是 `parseServerFrame` 把它收进 `$unknown` 逃生舱，载荷原样保留。
 *
 * 用例走真的解码器而不是手搓一个 `$unknown` 对象：这条路上"载荷还在不在"正是
 * 整件事的前提，手搓等于把它假设掉。
 */
function pluginFrame(seq: number, event: Record<string, unknown>) {
  const decoded = parseServerFrame({
    v: 2,
    vMinor: 15,
    seq,
    ts: seq,
    runId: 'r1',
    sessionId: 's1',
    kind: 'event',
    event,
  });
  if (!decoded.ok) {
    throw new Error(`这一帧本该解得出来：${decoded.error.message}`);
  }
  return decoded.frame;
}

describe('插件事件进转录', () => {
  /**
   * **app 不认识的插件也得画得出东西。** 事件自带呈现描述时，那份描述必须一路带到行上；
   * 丢在投影这一层的话，渲染器再通用也没有东西可画。
   */
  it('自带呈现描述的插件事件把描述带到行上', () => {
    const state = applyFrame(
      emptyTranscript(),
      pluginFrame(1, {
        type: 'acme-indexer.finished',
        display: {
          title: '重建索引',
          icon: 'database',
          tone: 'teal',
          blocks: [{ kind: 'fields', fields: [{ key: '文件', value: 128 }] }],
        },
      }),
    );
    const row = state.rows[0];
    expect(row?.view?.title).toBe('重建索引');
    expect(row?.view?.blocks).toHaveLength(1);
  });

  /**
   * **今天的行为是静默消失，这条守着它别回来。**
   *
   * 认不出的事件此前落进兜底分支、正文为空，随即被 `surfaceRows` 滤掉——装了插件、
   * 它发了事件、屏幕上一个字都没有，而没有任何一处会报错。
   */
  it('不带呈现描述的插件事件也留得下一行，不再静默消失', () => {
    const state = applyFrame(
      emptyTranscript(),
      pluginFrame(1, { type: 'acme-indexer.finished', message: '索引重建完毕' }),
    );
    expect(surfaceRows(state.rows)).toHaveLength(1);
    /*
     * **那句话在最前面，但它不再是正文的全部。**
     *
     * 判据从"等于"改成"以它开头"，原因是**正文的构成变了**：认不出的事件现在把
     * 本体一并摆出来（`transcript-foreign.ts` 的 `textOf`），好让「无法 debug」那类
     * 现场至少留下点线索。守的还是同一件事——插件写给人看的那句话到没到屏幕上、
     * 在不在最前面——只是不再顺带禁止后面跟着别的东西。
     *
     * **这份文件与那条「带着逃生舱的壳上线」的缺陷无关**，别把两件事读成一件：
     * 它整个在解码器的下游（`pluginFrame` 自己调 `parseServerFrame`），而界面收到
     * 逃生舱形态本来就是解码器该干的事，修好之后一个字都没变。
     */
    expect(surfaceRows(state.rows)[0]?.text?.startsWith('索引重建完毕')).toBe(true);
  });

  /**
   * 连一句话都没有的插件事件，退到**它自己声明的类型**——那是"认不出的原样显示"
   * 这条既有纪律（工具名、状态枚举、受阻分类都这么办）：用户至少还能拿它去搜。
   */
  it('一句话都没有时退到事件自己声明的类型，而不是空行', () => {
    const state = applyFrame(emptyTranscript(), pluginFrame(1, { type: 'acme-indexer.finished' }));
    const rows = surfaceRows(state.rows);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe('acme-indexer.finished');
  });

  /** 带描述的行同样得留得住：它的正文就是那张卡本身，没有 `text` 可供兜底判定。 */
  it('带描述的行不会被过滤掉', () => {
    const state = applyFrame(
      emptyTranscript(),
      pluginFrame(1, { type: 'acme-indexer.finished', display: { title: '重建索引' } }),
    );
    expect(surfaceRows(state.rows)).toHaveLength(1);
  });
});
