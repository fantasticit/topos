/**
 * 预览区那一格网页的可见性判据（`topos-preview-open-url` spec 场景 7）。
 *
 * 三个条件里有两个容易漏，而漏掉都不报错：**别条会话的网页画到这条会话右边**、
 * **翻到别的页去了那一格还立着**。
 */
import { describe, expect, it } from 'vitest';

import {
  visiblePagePreview,
  type PagePreviewState,
} from '@/features/conversation/ui/preview/visible-page-preview.js';

const PAGE: PagePreviewState = { sessionId: 's1', url: 'http://127.0.0.1:56417/', opened: 1 };

describe('该不该立这一格网页', () => {
  it('是这条会话、在转录这一屏、还没被关掉就立', () => {
    expect(visiblePagePreview(PAGE, 0, 's1', 'transcript')).toEqual(PAGE);
  });

  it('别条会话的不立', () => {
    expect(visiblePagePreview(PAGE, 0, 's2', 'transcript')).toBeNull();
  });

  it('不在转录这一屏就不立', () => {
    for (const route of ['library', 'plugin-route', 'expert-skills']) {
      expect(visiblePagePreview(PAGE, 0, 's1', route)).toBeNull();
    }
  });

  it('用户关掉之后不自己回来', () => {
    expect(visiblePagePreview(PAGE, 1, 's1', 'transcript')).toBeNull();
  });

  /**
   * **关掉之后再打开一次要能立起来，哪怕地址一模一样**——技能重跑一遍是常事。
   * 记"关掉了哪个地址"的话，它再也不会回来。
   */
  it('关掉之后又打开一次，同一个地址也要立起来', () => {
    const again = { ...PAGE, opened: 2 };

    expect(visiblePagePreview(again, 1, 's1', 'transcript')).toEqual(again);
  });

  it('没有网页时什么都不立', () => {
    expect(visiblePagePreview(null, 0, 's1', 'transcript')).toBeNull();
  });
});
