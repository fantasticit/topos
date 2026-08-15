/**
 * 产出的行内呈现（`topos-artifacts` tasks 9.3）。
 *
 * 这一节的全部要求就一句话：**产出时立刻给出可直接复制的取回命令，用户不必查文档。**
 * 一行"已产出 report.pdf"看起来友好，但它把"然后呢"留给了用户——而"然后"的答案
 * 是一条他从没见过的子命令。因此这里守两条：
 *
 *  1. 取回命令必须带**这一件产物的标识**，且必须是能原样粘进终端跑的形状；
 *  2. 产出行必须进**静态区**（冻结）——它是一件已经发生的事，不该随下一帧被覆盖。
 */
import { describe, expect, it } from 'vitest';

import {
  artifactGetCommand,
  excerptLines,
  formatBytes,
  supersededText,
} from '@/render/artifact.js';
import { EMPTY_TRANSCRIPT, createLedger, reduceAll } from '@/render/model.js';
import type { ViewEvent } from '@/render/types.js';

function published(id: string, name: string, bytes: number, excerpt?: string): ViewEvent {
  return {
    kind: 'artifact-published',
    id,
    name,
    category: 'document',
    bytes,
    labels: ['交付'],
    excerpt,
  };
}

function reduced(events: readonly ViewEvent[]): ReturnType<typeof reduceAll> {
  return reduceAll(EMPTY_TRANSCRIPT, events, createLedger());
}

describe('取回命令', () => {
  it('带上这一件产物的标识，缺省取回到当前目录', () => {
    expect(artifactGetCommand('a3f9c1')).toBe('topos artifact get a3f9c1 -o .');
  });

  it('可以指定落点——同一条命令的两个用法不分成两种写法', () => {
    expect(artifactGetCommand('a3f9c1', 'dist')).toBe('topos artifact get a3f9c1 -o dist');
  });
});

describe('大小的可读形态', () => {
  it('小于一千字节时按字节原样给出，不四舍五入成 0.0 KB', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(937)).toBe('937 B');
  });

  it('大到一定量级换单位，保留一位小数——两位在终端里只是噪声', () => {
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(2_517_000)).toBe('2.4 MB');
  });

  it('负数与非有限数不装作知道：**不显示一个编出来的大小**', () => {
    expect(formatBytes(-1)).toBe('大小未知');
    expect(formatBytes(Number.NaN)).toBe('大小未知');
  });
});

describe('取代关系的措辞', () => {
  it('说得出谁取代了谁——两个标识都在，否则这行没有信息量', () => {
    const text = supersededText('old-1', 'new-2');

    expect(text).toContain('old-1');
    expect(text).toContain('new-2');
  });
});

describe('摘录切行', () => {
  it('掐掉尾部空行——文本文件本来就以换行收尾，照直切会凭空多一条空行', () => {
    expect(excerptLines('甲\n乙\n', 10)).toEqual(['甲', '乙']);
    expect(excerptLines('甲\n乙\n\n  \n', 10)).toEqual(['甲', '乙']);
  });

  it('中间的空行留着：它是内容的一部分，抹掉就是在改内容', () => {
    expect(excerptLines('甲\n\n乙', 10)).toEqual(['甲', '', '乙']);
  });

  it('按上限截断；没有摘录时一行都不给', () => {
    expect(excerptLines('一\n二\n三\n四', 2)).toEqual(['一', '二']);
    expect(excerptLines(undefined, 3)).toEqual([]);
    expect(excerptLines('', 3)).toEqual([]);
  });
});

describe('产出进静态区', () => {
  it('一件产出冻结成一项，元数据与取回所需的标识都留在里面', () => {
    const state = reduced([published('a3f9c1', 'report.md', 2_517_000, '第一行')]);

    expect(state.frozen).toHaveLength(1);
    expect(state.frozen[0]?.body).toEqual({
      kind: 'artifact',
      id: 'a3f9c1',
      name: 'report.md',
      category: 'document',
      bytes: 2_517_000,
      labels: ['交付'],
      excerpt: '第一行',
    });
  });

  it('产出不进活跃区：它已经发生了，不该每帧重绘', () => {
    const state = reduced([published('a1', 'a.txt', 1)]);

    expect(state.activeTools).toEqual([]);
    expect(state.activeSegments).toEqual([]);
  });

  it('两件产出各占一项，不会被并成一条', () => {
    const state = reduced([published('a1', 'a.txt', 1), published('a2', 'b.txt', 2)]);

    expect(state.frozen.map((entry) => entry.id)).toHaveLength(2);
    expect(new Set(state.frozen.map((entry) => entry.id)).size).toBe(2);
  });

  it('取代事件同样留下一条可回看的记录，而不是被悄悄丢掉', () => {
    const state = reduced([
      published('a1', 'a.txt', 1),
      { kind: 'artifact-superseded', id: 'a1', by: 'a2' },
    ]);

    const last = state.frozen[state.frozen.length - 1]?.body;
    expect(last?.kind).toBe('note');
    expect(last?.kind === 'note' && last.text).toContain('a2');
  });

  it('没有摘录的产出照样冻结——降级形态是可用状态，不是缺陷', () => {
    const state = reduced([published('a1', 'a.bin', 10)]);

    const body = state.frozen[0]?.body;
    expect(body?.kind).toBe('artifact');
    expect(body?.kind === 'artifact' && body.excerpt).toBeUndefined();
  });
});
