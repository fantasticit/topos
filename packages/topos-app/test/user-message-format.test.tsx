/**
 * **用户说过的话，在历史里要和他打字时长得一样。**
 *
 * 两处实测到的不一致：
 *
 *  1. **换行没了。** 不带 mention 的消息直出裸字符串，而 HTML 会把连续空白折叠成一个空格
 *     ——用户分三行写的需求，在气泡里变成一整段跑马灯。带 mention 那条同样没救：
 *     `docOf` 把整段文本塞进**一个**段落节点，ProseMirror 也不会把 `\n` 变成换行。
 *  2. **两套渲染。** 带 mention 走只读 Tiptap 编辑器，不带的走裸字符串；而侧栏、工作栏、
 *     任务清单三处走的是 `MentionText`。同一枚芯片有两条产生路径，排版细节迟早分叉。
 *
 * 统一到轻的那一套：`MentionText` + `white-space: pre-wrap`。两条路渲染的本来就是
 * **同一个 `MentionChip`**（编辑器那条经 `MentionNodeView` 也是它），所以芯片长相不变，
 * 少掉的只是转录里每条消息一个编辑器实例。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { UserMessage } from '@/UserMessage.js';
import { appUiExtensions } from '@/ui-extensions.js';
import { TranscriptExtensionContext } from '@/ui-transcript-context.js';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

afterEach(() => {
  cleanup();
  appUiExtensions.disposeOwner('fixture-reference');
});

describe('用户消息', () => {
  it('mention 画成芯片', () => {
    const view = render(<UserMessage text="@skill{create-topos-plugin} 随便开发个插件" />);

    const chip = view.container.querySelector('[data-mention-kind="skill"]');
    expect(chip?.getAttribute('data-mention-id')).toBe('create-topos-plugin');
    expect(view.container.textContent).not.toContain('@skill{');
  });

  it('换行原样留着——用户分行写的东西不该被折成一段', () => {
    const view = render(<UserMessage text={'第一行\n第二行\n\n第三段'} />);

    expect(view.container.textContent).toBe('第一行\n第二行\n\n第三段');
  });

  it('既有换行又有 mention 时两样都在', () => {
    const view = render(<UserMessage text={'@expert{writer} 帮我写\n分两段'} />);

    expect(view.container.querySelector('[data-mention-kind="expert"]')).not.toBeNull();
    expect(view.container.textContent).toContain('\n');
  });

  it('插件引用由对应来源打开，不需要宿主识别引用种类', async () => {
    const opened: string[] = [];
    appUiExtensions.register('fixture-reference', 'mention.source', {
      id: 'fixture-reference:mention',
      key: 'fixture',
      label: '引用',
      mount: () => undefined,
      open: (item) => {
        opened.push(item.id);
      },
    });
    const view = render(
      <TranscriptExtensionContext.Provider value={{ services: () => ({}) }}>
        <UserMessage text="看看 @fixture{notes.md}" />
      </TranscriptExtensionContext.Provider>,
    );

    const chip = view.container.querySelector('[data-mention-kind="fixture"]');
    expect(chip?.getAttribute('data-mention-open')).toBe('true');
    (chip as HTMLElement).click();
    await waitFor(() => expect(opened).toEqual(['notes.md']));
  });

  it('未提供服务端口的引用保持只读', () => {
    const view = render(<UserMessage text="@skill{a} @expert{b}" />);

    for (const kind of ['skill', 'expert']) {
      expect(
        view.container
          .querySelector(`[data-mention-kind="${kind}"]`)
          ?.getAttribute('data-mention-open'),
      ).toBeNull();
    }
  });
});

describe('同一句话在输入框与气泡里一样高', () => {
  /**
   * 行高此前是**两份字面量**（输入框 1.5、气泡 1.55）。差值小到没人会去查，但它是
   * 「两处各写一遍必然漂移」的标准形态：下一次谁调其中一个，另一个不会跟着动，
   * 也不会有任何东西报错——而用户看到的是「一按发送，文字自己重排了一下」。
   *
   * 判据是**两处引的是同一个 token**，不是「两个数字碰巧相等」：后者在有人把两处
   * 一起改成另一对不同的数之后照样绿。
   */
  function blockOf(file: string, selector: string): string {
    const css = readFileSync(path.join(srcDir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const at = css.indexOf(selector);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  }

  it('输入框与气泡引同一个行高 token', () => {
    const composer = blockOf('composer-editor.module.css', '.editor {');
    const bubble = blockOf('app-transcript.module.css', '.userBubble {');

    expect(composer).toMatch(/line-height:\s*var\(--leading-message\)/);
    expect(bubble).toMatch(/line-height:\s*var\(--leading-message\)/);
  });

  it('那个 token 只在 tokens.css 里定义一次', () => {
    const tokens = readFileSync(path.join(srcDir, 'tokens.css'), 'utf8');

    expect(tokens.match(/--leading-message:/g)).toHaveLength(1);
  });
});

describe('气泡保留空白', () => {
  it('样式里写了 pre-wrap，否则换行在 HTML 里会被折叠掉', () => {
    const css = readFileSync(path.join(srcDir, 'app-transcript.module.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    const at = css.indexOf('.userBubble {');
    const body = css.slice(at, css.indexOf('}', at));

    expect(body).toMatch(/white-space:\s*pre-wrap/);
  });
});
