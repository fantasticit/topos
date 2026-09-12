/**
 * **宿主接管了一次本机网页的打开，界面得收得到那个地址**
 * （`topos-preview-open-url` D1，spec 场景 5）。
 *
 * 这条路上有两关，两关都真实丢过东西：
 *
 *  1. `parseClientEnvelope` 是**白名单逐字段重建**的——漏一档的形态是宿主那半边挂上去、
 *     reducer 那半边读进来，中间这一关把它整个丢掉，而全仓一条用例都不会红
 *     （`replay` 标记就这么在生产里失效过一整轮，那段话写在契约文件的文件头上）。
 *  2. 收进来之后要落进状态，界面才画得出来。
 *
 * 另外守一条**安全判据**：界面不因为"宿主发来了"就相信一个地址。同一条纪律写在
 * `@topos/core` 的 `protocol/presentation.ts` 文件头上——生产端的类型与消费端的解码器
 * 刻意不是同一个。
 */
import { describe, expect, it } from 'vitest';

import { applyEnvelope, emptyLive } from '@/app/composition/live-state.js';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';

const LOCAL = 'http://127.0.0.1:56417/?doc=demo';

describe('预览区那条信封', () => {
  it('认得出来，且逐字段重建', () => {
    expect(parseClientEnvelope({ type: 'preview', sessionId: 's1', url: LOCAL })).toEqual({
      type: 'preview',
      sessionId: 's1',
      url: LOCAL,
    });
  });

  /**
   * **不是本机地址的一律丢掉。** 界面这一侧读的是 `@topos/core/protocol` 里那条判据，
   * 与宿主决定"拦不拦"读的是同一个函数——两处各写一遍的下场是其中一处漏档。
   */
  it('地址不是本机网页就丢掉', () => {
    for (const url of [
      /*
       * **前缀伪装那一档是这条断言唯一真正危险的错法**：它是一个能解析、能加载的外部
       * 地址，而这一格里的页面带着脚本权限。此前这张表里全是一眼就落选的
       * （`javascript:` / `file:` / 空串），界面这一层因此没有区分力——把地址判据整个
       * 删掉也只有 core 的用例会红。
       */
      'http://127.0.0.1.example.internal/',
      'http://localhost.attacker.invalid/',
      'https://notlocalhost/',
      'javascript:alert(1)',
      'file:///etc/passwd',
      '',
    ]) {
      expect(parseClientEnvelope({ type: 'preview', sessionId: 's1', url })).toBeUndefined();
    }
  });

  it('缺字段的丢掉', () => {
    expect(parseClientEnvelope({ type: 'preview', url: LOCAL })).toBeUndefined();
    expect(parseClientEnvelope({ type: 'preview', sessionId: 's1' })).toBeUndefined();
  });

  it('收进状态，界面据此把预览区换成这一页', () => {
    const next = applyEnvelope(emptyLive(), { type: 'preview', sessionId: 's1', url: LOCAL });

    expect(next.pagePreview).toEqual({ sessionId: 's1', url: LOCAL, opened: 1 });
  });

  /**
   * **同一时刻只开一格**（spec 场景 7）：再来一个就换掉这一页，不并排开两格。
   * `opened` 每次都往前走，界面据它判断"这是一次新的打开"——两次打开同一个地址
   * 也要算两次，否则用户关掉之后它再也不会回来。
   */
  it('再来一个换掉这一页，同一个地址也算一次新的打开', () => {
    const first = applyEnvelope(emptyLive(), { type: 'preview', sessionId: 's1', url: LOCAL });
    const second = applyEnvelope(first, {
      type: 'preview',
      sessionId: 's1',
      url: 'http://localhost:3000/',
    });
    const third = applyEnvelope(second, {
      type: 'preview',
      sessionId: 's1',
      url: 'http://localhost:3000/',
    });

    expect([second.pagePreview?.url, second.pagePreview?.opened]).toEqual([
      'http://localhost:3000/',
      2,
    ]);
    expect(third.pagePreview?.opened).toBe(3);
  });
});
