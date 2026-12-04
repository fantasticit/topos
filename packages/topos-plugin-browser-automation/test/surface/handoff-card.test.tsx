/**
 * 接管卡（本 change 初稿 v1 的 S4）：工具发出的输入请求由本插件的输入请求界面画成一张卡。
 *
 * - 「已完成，继续」作答 `done` 这一选项；「取消」与 Esc 以取消动作（`{ kind: 'cancel' }`）作答，
 *   不作答取消那一选项，历史卡才是「已取消」；同一张卡只作答一次。
 * - 「打开浏览器」只调带到前台的 control，不作答，卡留着；答不成时按钮恢复可再点，不出提示
 *   （已批文字里没有这一句）。
 * - 卡上有站点与模型给出的原因；卡出现时焦点在主按钮，Tab 依次经过三个按钮。
 *
 * 定位元素用数据属性与可访问名称，不断言文案与颜色。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HANDOFF_TITLE } from '@/copy.js';
import {
  HANDOFF_CANCEL_CHOICE,
  HANDOFF_DONE_CHOICE,
  HANDOFF_REVEAL,
  HANDOFF_SURFACE_ID,
  PLUGIN_ID,
  type HandoffPayload,
} from '@/handoff-methods.js';
import { HandoffCard } from '@/surface/handoff/HandoffCard.js';
import { handoffPayloadOf } from '@/surface/handoff/handoff-request.js';

afterEach(cleanup);

const PAYLOAD: HandoffPayload = {
  sessionId: 's-1',
  tabId: 't-1',
  site: 'http://127.0.0.1:8080',
  reason: 'r-login-required',
};

type RevealAnswer = () => Promise<unknown>;

/** 挂上接管卡：作答走 `call`，「打开浏览器」走 `callControl`，后者的答复由用例给。 */
function mount(onReveal: RevealAnswer = async () => ({ revealed: true })) {
  const call = vi.fn(async (_method: string, _params?: Record<string, unknown>) => ({
    accepted: true,
  }));
  const callControl = vi.fn(async (_method: string, _params?: Record<string, unknown>) =>
    onReveal(),
  );
  render(<HandoffCard client={{ call, callControl }} payload={PAYLOAD} />);
  const answers = () =>
    call.mock.calls
      .filter(([method]) => method === 'input-request.answer')
      .map(([, params]) => params?.action as { kind: string; choiceId?: string; value?: string });
  return { answers, call, callControl };
}

/** 一个由测试决定何时结束的答复。 */
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const pick = (selector: string) => document.querySelector<HTMLElement>(selector);
const doneButton = () => pick('[data-handoff-done]')!;
const revealButton = () => pick('[data-handoff-reveal]')!;
const cancelButton = () => pick('[data-handoff-cancel]')!;
const pressEscape = () => fireEvent.keyDown(document, { key: 'Escape' });

describe('接管卡：作答', () => {
  it('点主按钮作答 done，不调带到前台的 control', async () => {
    const { answers, callControl } = mount();
    fireEvent.click(doneButton());
    await waitFor(() => expect(answers()).toHaveLength(1));
    expect(answers()[0]).toMatchObject({ kind: 'choice', choiceId: HANDOFF_DONE_CHOICE });
    expect(answers()[0]?.value).toBeTruthy();
    expect(callControl).not.toHaveBeenCalled();
  });

  it('点「取消」以取消动作作答，不作答取消那一选项', async () => {
    const { answers } = mount();
    fireEvent.click(cancelButton());
    await waitFor(() => expect(answers()).toHaveLength(1));
    expect(answers()[0]).toEqual({ kind: 'cancel' });
    expect(answers()[0]?.choiceId).not.toBe(HANDOFF_CANCEL_CHOICE);
  });

  it('Esc 以取消动作作答', async () => {
    const { answers } = mount();
    pressEscape();
    await waitFor(() => expect(answers()).toHaveLength(1));
    expect(answers()[0]).toEqual({ kind: 'cancel' });
  });

  it('输入法组字中的 Esc 不作答', async () => {
    const { answers } = mount();
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    fireEvent.click(revealButton());
    await waitFor(() => expect(revealButton().getAttribute('aria-busy')).not.toBe('true'));
    expect(answers()).toHaveLength(0);
  });

  it('同一张卡只作答一次：作答之后再点或再按 Esc 都不再发', async () => {
    const { answers } = mount();
    fireEvent.click(doneButton());
    fireEvent.click(cancelButton());
    pressEscape();
    fireEvent.click(doneButton());
    await waitFor(() => expect(answers()).toHaveLength(1));
    expect(answers()[0]).toMatchObject({ choiceId: HANDOFF_DONE_CHOICE });
  });
});

describe('接管卡：打开浏览器', () => {
  it('调带到前台的 control，参数取自请求，不作答，卡留着', async () => {
    const { answers, callControl } = mount();
    fireEvent.click(revealButton());
    await waitFor(() => expect(callControl).toHaveBeenCalledTimes(1));
    expect(callControl).toHaveBeenCalledWith(HANDOFF_REVEAL, {
      sessionId: PAYLOAD.sessionId,
      tabId: PAYLOAD.tabId,
    });
    await waitFor(() => expect(revealButton().getAttribute('aria-busy')).not.toBe('true'));
    expect(answers()).toHaveLength(0);
    expect(doneButton()).not.toBeNull();
  });

  it('在途时再点不重复调用', async () => {
    const answer = pending<unknown>();
    const { callControl } = mount(() => answer.promise);
    fireEvent.click(revealButton());
    await waitFor(() => expect(revealButton().getAttribute('aria-busy')).toBe('true'));
    fireEvent.click(revealButton());
    expect(callControl).toHaveBeenCalledTimes(1);
    answer.resolve({ revealed: true });
    await waitFor(() => expect(revealButton().getAttribute('aria-busy')).not.toBe('true'));
  });

  it.each([
    ['答没有带到前台', async () => ({ revealed: false })],
    ['调用本身失败', async () => Promise.reject(new Error('sample failure'))],
  ])('%s：不作答，按钮恢复、焦点留在它上面，可以再点', async (_label, onReveal) => {
    const { answers, callControl } = mount(onReveal);
    revealButton().focus();
    fireEvent.click(revealButton());
    await waitFor(() => expect(callControl).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(revealButton().getAttribute('aria-busy')).not.toBe('true'));
    expect(document.activeElement).toBe(revealButton());
    expect(answers()).toHaveLength(0);
    fireEvent.click(revealButton());
    await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
    expect(answers()).toHaveLength(0);
  });
});

describe('接管卡：内容与键盘', () => {
  it('卡以标题命名；站点与模型给出的原因各在自己的位置上', () => {
    mount();
    expect(screen.getByRole('region', { name: HANDOFF_TITLE })).not.toBeNull();
    expect(pick('[data-handoff-site]')?.textContent).toContain(PAYLOAD.site);
    expect(pick('[data-handoff-reason]')?.textContent).toContain(PAYLOAD.reason);
  });

  it('卡出现时焦点在主按钮；Tab 顺序是主按钮、打开浏览器、取消', () => {
    mount();
    expect(document.activeElement).toBe(doneButton());
    const order = [...document.querySelectorAll('button')];
    expect(order).toEqual([doneButton(), revealButton(), cancelButton()]);
    expect(order.every((button) => button.tabIndex >= 0)).toBe(true);
  });
});

describe('接管卡：从平台给的当前请求里取出本插件的 payload', () => {
  const requestWith = (configuration: Record<string, unknown>) => ({
    pendingId: 'p-1',
    request: { type: 'input', prompt: 'p', configuration, allowCustom: false },
  });
  const ours = { pluginId: PLUGIN_ID, surfaceId: HANDOFF_SURFACE_ID, payload: PAYLOAD };

  it('本插件接管卡的请求取得出 payload', () => {
    expect(handoffPayloadOf(requestWith(ours))).toEqual(PAYLOAD);
  });

  it.each([
    ['别的插件', { ...ours, pluginId: 'other-plugin' }],
    ['别的界面', { ...ours, surfaceId: 'other-surface' }],
    ['缺标签页', { ...ours, payload: { ...PAYLOAD, tabId: undefined } }],
    ['站点不是字符串', { ...ours, payload: { ...PAYLOAD, site: 1 } }],
  ])('%s：取不出', (_label, configuration) => {
    expect(handoffPayloadOf(requestWith(configuration))).toBeNull();
  });

  it('不是输入请求：取不出', () => {
    expect(handoffPayloadOf({ pendingId: 'p', request: { type: 'permission' } })).toBeNull();
    expect(handoffPayloadOf(null)).toBeNull();
  });
});
