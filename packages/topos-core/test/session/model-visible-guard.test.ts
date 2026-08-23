/**
 * D3 的**运行期强制**：投影不得凭空拼接（`topos-plugin-open-surface` §2）。
 *
 * `fabricatedStrings` 本身只是一份判据，仓内三个包在自己的用例里调它——而**第三方
 * 插件的用例我们不跑**。第三方即将能注册模型可见事件的投影器，所以这条判据必须在
 * 每一次投影之后当场跑一遍，否则它是劝告不是约束。
 *
 * 三条裁决在下面各有用例钉着：
 *
 *  1. **降级而不是抛错**：抛错会让一个第三方投影器的 bug 打死整次会话重建，
 *     而重建是排障最后的手段；
 *  2. **降级而不是照投**：照投等于让不可重建的正文进模型历史，那正是这条要防的事；
 *  3. **出声的通道是可选回调**：缺席即"没人看"，不是崩溃。
 *
 * 降级的确切语义是「**这一次**投影按投影器不在场处理」，与 `derive.ts` 里
 * 「没有登记投影规则的扩展事件被直接跳过」逐字同义——所以守卫的返回类型是
 * `Projection | undefined`，接线处漏接那一支是编译错误。
 */
import { describe, expect, it } from 'vitest';

import {
  type FabricatedProjectionNotice,
  fabricatedStrings,
  guardModelVisibleProjector,
} from '@/session/model-visible';
import type { ExtensionEvent } from '@/session/types';

const KEY = 'topos-test.guarded';

function event(text: string): ExtensionEvent {
  return { type: 'extension', extType: KEY, payload: { text } };
}

/** 老实投影：把事件里那段正文原样搬出来，一个字符都不新造。 */
function honest(one: ExtensionEvent) {
  return {
    kind: 'message' as const,
    role: 'user' as const,
    content: [{ kind: 'text' as const, text: String(one.payload.text) }],
  };
}

/** 收集回调报上来的材料；不装回调时传 `undefined`。 */
function collector(): {
  readonly notices: FabricatedProjectionNotice[];
  readonly onFabricated: (notice: FabricatedProjectionNotice) => void;
} {
  const notices: FabricatedProjectionNotice[] = [];
  return { notices, onFabricated: (notice) => void notices.push(notice) };
}

describe('投影守卫：老实投影照常通过', () => {
  it('判据为空时原样交出投影产物，一个字节不改', () => {
    const guarded = guardModelVisibleProjector<ExtensionEvent>(KEY, honest);
    const one = event('数据库禁止外键');

    expect(guarded(one)).toEqual(honest(one));
  });

  it('判据为空时回调一声不响——回调是异常通道，不是流水账', () => {
    const sink = collector();
    const guarded = guardModelVisibleProjector<ExtensionEvent>(KEY, honest, sink.onFabricated);

    guarded(event('原文'));

    expect(sink.notices).toEqual([]);
  });
});

describe('投影守卫：凭空拼接被降级', () => {
  it('投影时拼一段事件里没有的正文，这一次投影按投影器不在场处理', () => {
    const guarded = guardModelVisibleProjector<ExtensionEvent>(KEY, (one) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: `你此前记下的事实：${String(one.payload.text)}` }],
    }));

    expect(guarded(event('原文'))).toBeUndefined();
  });

  it('回调收到的是「哪个来源的哪条事件拼了哪些字符串」，三样齐全', () => {
    const sink = collector();
    const one = event('原文');
    const guarded = guardModelVisibleProjector<ExtensionEvent>(
      KEY,
      (each) => ({
        kind: 'message',
        role: 'user',
        content: [{ kind: 'text', text: `你此前记下的事实：${String(each.payload.text)}` }],
      }),
      sink.onFabricated,
    );

    guarded(one);

    expect(sink.notices).toEqual([
      { key: KEY, event: one, fabricated: ['你此前记下的事实：原文'] },
    ]);
  });

  it('报上来的那批字符串与 `fabricatedStrings` 逐字相同——判据只有一份，不另发明', () => {
    const sink = collector();
    const one = event('原文');
    const fabricator = (each: ExtensionEvent) => ({
      kind: 'message' as const,
      role: 'user' as const,
      content: [
        { kind: 'text' as const, text: '第一段是造的' },
        { kind: 'text' as const, text: String(each.payload.text) },
        { kind: 'text' as const, text: '第二段也是造的' },
      ],
    });
    const guarded = guardModelVisibleProjector<ExtensionEvent>(KEY, fabricator, sink.onFabricated);

    guarded(one);

    expect(sink.notices.map((notice) => notice.fabricated)).toEqual([
      fabricatedStrings(one, fabricator(one)),
    ]);
  });

  it('降级的是这一次，不是这个投影器——同一个投影器碰上老实的事件照投不误', () => {
    const sink = collector();
    const guarded = guardModelVisibleProjector<ExtensionEvent>(
      KEY,
      (one) => ({
        kind: 'message',
        role: 'user',
        content: [{ kind: 'text', text: String(one.payload.text).replace('要造的', '造出来的') }],
      }),
      sink.onFabricated,
    );

    const fabricated = guarded(event('这段里有要造的'));
    const clean = guarded(event('这段干干净净'));

    expect([fabricated, clean]).toEqual([
      undefined,
      { kind: 'message', role: 'user', content: [{ kind: 'text', text: '这段干干净净' }] },
    ]);
  });
});

describe('投影守卫：选段与加标题同样算凭空拼接', () => {
  it('只截取事件正文的一段也被判为拼接——判据是完整字符串的集合成员判定', () => {
    const sink = collector();
    const guarded = guardModelVisibleProjector<ExtensionEvent>(
      KEY,
      (one) => ({
        kind: 'message',
        role: 'user',
        content: [{ kind: 'text', text: String(one.payload.text).slice(0, 4) }],
      }),
      sink.onFabricated,
    );

    const projection = guarded(event('前四个字之后还有很多'));

    expect([projection, sink.notices.map((notice) => notice.fabricated)]).toEqual([
      undefined,
      [['前四个字']],
    ]);
  });

  it('只在正文前面加一行标题也被判为拼接——标题要生效就得先写进事件', () => {
    const sink = collector();
    const guarded = guardModelVisibleProjector<ExtensionEvent>(
      KEY,
      (one) => ({
        kind: 'message',
        role: 'user',
        content: [
          { kind: 'text', text: '## 此前的事实' },
          { kind: 'text', text: String(one.payload.text) },
        ],
      }),
      sink.onFabricated,
    );

    const projection = guarded(event('数据库禁止外键'));

    expect([projection, sink.notices.map((notice) => notice.fabricated)]).toEqual([
      undefined,
      [['## 此前的事实']],
    ]);
  });
});

describe('投影守卫：回调缺席即没人看，不是崩溃', () => {
  it('不装回调时凭空拼接照样降级，且不抛任何东西', () => {
    const guarded = guardModelVisibleProjector<ExtensionEvent>(KEY, (one) => ({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: `补一句：${String(one.payload.text)}` }],
    }));

    expect(guarded(event('原文'))).toBeUndefined();
  });

  it('投影器自己抛错时守卫不接管——那是投影器的 bug，不是拼接，别在这里吞掉', () => {
    const guarded = guardModelVisibleProjector<ExtensionEvent>(KEY, () => {
      throw new Error('投影器自己炸了');
    });

    expect(() => guarded(event('原文'))).toThrow('投影器自己炸了');
  });
});
