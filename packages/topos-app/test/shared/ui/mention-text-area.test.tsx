/**
 * **能画芯片的多行输入。**
 *
 * 定时任务的提示词格此前是 `Input.TextArea`，而技能是以 `@skill{id}` 这串文法写进那段
 * 正文的——纯文本框画不出芯片，用户在「技能」菜单里选一个，看到的是一串源码。
 *
 * 两条性质各守一半，缺一条都会绿着放过一个坏形态：
 *
 *  1. **存着的 mention 打开就是芯片**（hydrate）。少了它，一条早就存好的任务打开来
 *     仍是源码，而"新选的那个变成了芯片"照样绿。
 *  2. **敲进去的每一个字都交得出去**。回灌与自身编辑之间有一个环，写错的现象是
 *     光标跳文首、或者字被吞掉——而那种缺陷断言"渲染出芯片"是看不见的。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { MentionTextArea } from '@/shared/ui/MentionTextArea.js';

afterEach(() => {
  cleanup();
});

function Harness(props: { initial: string; seen: string[] }) {
  const [text, setText] = useState(props.initial);
  return (
    <MentionTextArea
      hook="data-prompt"
      label="提示词"
      text={text}
      onChange={(next) => {
        props.seen.push(next);
        setText(next);
      }}
    />
  );
}

const surface = (): HTMLElement => document.querySelector('[data-prompt]') as HTMLElement;

describe('MentionTextArea', () => {
  it('正文里存着的 mention 打开就是一枚芯片，不是源码', async () => {
    render(<Harness initial="每天早上 @skill{research} 一下昨天的进展。" seen={[]} />);

    await waitFor(() => {
      expect(document.querySelector('[data-mention-kind="skill"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-mention-id]')?.getAttribute('data-mention-id')).toBe(
      'research',
    );
    // 芯片画出来了，源码就不该还在正文里。
    expect(surface().textContent ?? '').not.toContain('@skill{');
  });

  it('敲进去的字一个不少地交出去', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    render(<Harness initial="" seen={seen} />);

    await user.click(surface());
    await user.keyboard('汇总昨天的进展。');

    await waitFor(() => {
      expect(seen[seen.length - 1]).toBe('汇总昨天的进展。');
    });
  });

  /**
   * **外面往正文里追加一段引用，这一格要跟着长出芯片。**
   *
   * 这是定时任务页真正的那条路：「技能」菜单选中一项，`promptWithSkill` 把 `@skill{id}`
   * 追加到草稿的 `prompt` 上，再由外面递进来。上面那道防回声的闸如果写成"一概不回灌"，
   * 用户会看见菜单关了、输入框里什么都没多——而两条打字的用例照样全绿。
   */
  it('外面追加的引用会回灌成一枚新芯片', async () => {
    function External() {
      const [text, setText] = useState('汇总昨天的进展。');
      return (
        <>
          <button
            type="button"
            data-add-skill
            onClick={() => {
              setText((current) => `${current} @skill{research}`);
            }}
          >
            加一个技能
          </button>
          <MentionTextArea hook="data-prompt" label="提示词" text={text} onChange={setText} />
        </>
      );
    }
    const user = userEvent.setup();
    render(<External />);
    expect(document.querySelector('[data-mention-kind="skill"]')).toBeNull();

    await user.click(document.querySelector('[data-add-skill]') as HTMLElement);

    await waitFor(() => {
      expect(document.querySelector('[data-mention-kind="skill"]')).not.toBeNull();
    });
    expect(surface().textContent ?? '').not.toContain('@skill{');
  });
});
