/**
 * 「模型正在生成工具入参」要**画到屏幕上**。
 *
 * 核心补上了信号（`tool.pending`，协议次版本 11），但信号发出来没人画等于没修：
 * 用户看到的仍然是一个跳动的「打磨中… 9m55s」，而实测里那段静默就是这么来的
 * ——它花了将近十分钟生成一次 `Write` 的 `content`。
 *
 * **翻成既有的 `tool-started`**，不新增视图事件：渲染层早就按 `callId` 去重
 * （`render/model.ts` 的"同一个 callId 重复开始：更新已有那一行，绝不再追加一行"），
 * 于是 pending → pending → started 会落在**同一行**上，字节数一路长上去，
 * 最后被真正的入参摘要顶替。新增一种视图事件反而要在渲染层再写一遍归组。
 */
import { describe, expect, it } from 'vitest';

import { translateEvent } from '@/view/translate.js';

describe('入参生成中的信号画在工具行上', () => {
  it('翻成工具行，且带得出是哪个调用、哪个工具', () => {
    const view = translateEvent({
      type: 'tool.pending',
      callId: 'c1',
      name: 'Write',
      bytes: 0,
    });

    expect(view).toMatchObject({ kind: 'tool-started', callId: 'c1', name: 'Write' });
  });

  it('detail 报的是**已收到多少**——那是这段等待里唯一在变的数字', () => {
    const small = translateEvent({
      type: 'tool.pending',
      callId: 'c1',
      name: 'Write',
      bytes: 4_096,
    });
    const large = translateEvent({
      type: 'tool.pending',
      callId: 'c1',
      name: 'Write',
      bytes: 65_536,
    });

    const first = small?.kind === 'tool-started' ? small.detail : undefined;
    const second = large?.kind === 'tool-started' ? large.detail : undefined;
    expect(first).toBeDefined();
    // 两次的读数必须不同：一个不变的数字与静止无异，而"它在推进"正是要传达的事。
    expect(second).not.toBe(first);
  });

  it('刚开始（零字节）也画一行——**先说出要调哪个工具**比报数字更要紧', () => {
    const view = translateEvent({
      type: 'tool.pending',
      callId: 'c1',
      name: 'Write',
      bytes: 0,
    });

    expect(view?.kind).toBe('tool-started');
  });
});
