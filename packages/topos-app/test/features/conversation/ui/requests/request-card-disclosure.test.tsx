/**
 * 转录里那张请求卡片的**展开 / 收起**。
 *
 * 它从前是原生 `<details>` / `<summary>`：原生 details 的高度没法只靠 CSS 过渡
 * （`::details-content` 太新，本仓要跑的 WKWebView 上不能依赖），于是这一张的正文
 * 是硬切出来的。换成受控结构之后，**summary 白送的那几样必须逐条还在**：
 *
 *  - 触发器是真按钮：回车与空格都能开合；
 *  - `aria-expanded` 如实翻转，`aria-controls` 指向一个真实存在的容器；
 *  - 收起时正文对读屏与 Tab 都不可达（挂 `inert`，不是靠视觉上看不见糊弄过去）。
 *
 * 断的是结构与可达性，**一个字的文案、一个色值都不断**。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { RequestFrame } from '@topos/core/protocol';

afterEach(cleanup);

const FRAME = {
  v: 1,
  runId: 'r',
  seq: 1,
  ts: 1,
  kind: 'request',
  id: 'q1',
  request: { type: 'input', prompt: '往哪走？' },
} as RequestFrame;

function renderCard(): HTMLElement {
  render(
    <TranscriptPane
      transcript={applyFrame(emptyTranscript(), FRAME)}
      session={
        {
          sessionId: 's',
          workspaceId: 'w',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: { q1: { status: 'answered', value: '东' } },
        } as never
      }
    />,
  );
  return document.querySelector('[data-request-disclosure]') as HTMLElement;
}

/** 触发器声称自己控着哪一块，那一块就得真的在文档里——悬空引用读屏软件读不出来。 */
function controlledBy(toggle: HTMLElement): HTMLElement {
  const id = toggle.getAttribute('aria-controls') ?? '';
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`aria-controls 指向的容器不存在：${id}`);
  }
  return found;
}

describe('请求卡片的展开键', () => {
  it('进场收起，正文对读屏与 Tab 都不可达', () => {
    const toggle = renderCard();

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(controlledBy(toggle).hasAttribute('inert')).toBe(true);
  });

  it('回车键展开，空格键收回', async () => {
    const toggle = renderCard();
    toggle.focus();

    await userEvent.keyboard('[Enter]');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(controlledBy(toggle).hasAttribute('inert')).toBe(false);

    await userEvent.keyboard('[Space]');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(controlledBy(toggle).hasAttribute('inert')).toBe(true);
  });

  /**
   * 收起时正文仍在 DOM 里（高度过渡要它在场），所以「答案在不在」这条事实
   * 不能再拿"元素存不存在"去断——判据是**那一段可不可达**。
   */
  it('正文一直在场，可不可达才是开合的判据', async () => {
    const toggle = renderCard();
    const body = controlledBy(toggle);

    expect(body.querySelector('[data-request-answer]')).not.toBeNull();

    await userEvent.click(toggle);

    expect(body.hasAttribute('inert')).toBe(false);
    expect(body.querySelector('[data-request-answer]')).not.toBeNull();
  });
});
