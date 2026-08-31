/**
 * **在界面上看正文、改正文。**
 *
 * 宿主一直有 `skill.read` / `skill.write` / `expert.read` / `expert.write`，界面一个
 * 都没调过：点开一个技能看它写了什么都做不到，更别说改。
 *
 * 一条必须在界面上说清的语义：技能与专家是**三层叠加**的（包自带 → 用户级
 * `~/.topos/skills` → 工作区级），而 `write` **只写进工作区那一层**。也就是说编辑一份
 * 内置技能 = 在当前工作区里建一份同名的覆盖它。不说清的话，用户以为自己改的是
 * 全局那份，换个工作区回头发现改动"没了"。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SkillUi as ConnectorsPane } from '@/../test/fixtures/skill-ui.js';

afterEach(() => {
  cleanup();
});

describe('连接器页上的资产编辑', () => {
  it('点一份技能去读它的正文', async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => '# 原正文');
    render(
      <ConnectorsPane skills={[{ name: 'research' }]} onReadAsset={read} onWriteAsset={vi.fn()} />,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-connector-kind="skill"]')).not.toBeNull(),
    );
    await user.click(
      document.querySelector('[data-connector-kind="skill"][data-asset-id="research"]')!,
    );

    expect(read.mock.calls).toEqual([['skill', 'research']]);
  });

  it('可打开的技能卡片具备按钮语义，并可用键盘打开', async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => '# 原正文');
    render(
      <ConnectorsPane skills={[{ name: 'research' }]} onReadAsset={read} onWriteAsset={vi.fn()} />,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-connector-kind="skill"]')).not.toBeNull(),
    );
    const card = document.querySelector(
      '[data-connector-kind="skill"][data-asset-id="research"]',
    ) as HTMLElement;
    expect([card.getAttribute('role'), card.tabIndex]).toEqual(['button', 0]);

    card.focus();
    await user.keyboard('{Enter}');
    expect(read.mock.calls).toEqual([['skill', 'research']]);
  });

  it('读回来的正文默认渲染 markdown，切到源码才进编辑框', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'research' }]}
        onReadAsset={async () => '### 技能描述\n- bash'}
        onWriteAsset={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-connector-kind="skill"]')).not.toBeNull(),
    );
    await user.click(
      document.querySelector('[data-connector-kind="skill"][data-asset-id="research"]')!,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-skill-editor-mode="preview"]')).not.toBeNull(),
    );
    await waitFor(() =>
      expect(document.querySelector('[data-skill-editor-mode="preview"] h3')).not.toBeNull(),
    );
    expect(document.querySelector('[data-asset-body]')).toBeNull();

    await user.click(document.querySelector('[data-asset-mode="source"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-asset-body]')?.getAttribute('contenteditable')).toBe(
        'true',
      );
    });
    expect(document.querySelector('[data-asset-source]')?.getAttribute('data-asset-source')).toBe(
      '### 技能描述\n- bash',
    );
  });

  /*
   * **写入落在工作区层这件事得在界面上说出来。** 读到的可能是包自带或用户级那一份，
   * 而保存只会在工作区里建一份同名的覆盖它——不说的话用户以为改的是全局那份。
   */
  it('编辑器上标明写入落在工作区那一层', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'research' }]}
        onReadAsset={async () => '# 原正文'}
        onWriteAsset={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-connector-kind="skill"]')).not.toBeNull(),
    );
    await user.click(
      document.querySelector('[data-connector-kind="skill"][data-asset-id="research"]')!,
    );

    expect(
      document
        .querySelector('[data-asset-editor="research"]')
        ?.getAttribute('data-asset-write-scope'),
    ).toBe('workspace');
  });

  it('保存把改过的正文交出去', async () => {
    const user = userEvent.setup();
    const write = vi.fn(async () => true);
    render(
      <ConnectorsPane
        skills={[{ name: 'research' }]}
        onReadAsset={async () => '原正文'}
        onWriteAsset={write}
      />,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-connector-kind="skill"]')).not.toBeNull(),
    );
    await user.click(
      document.querySelector('[data-connector-kind="skill"][data-asset-id="research"]')!,
    );
    await user.click(document.querySelector('[data-asset-mode="source"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-asset-body]')?.getAttribute('contenteditable')).toBe(
        'true',
      );
      expect(document.activeElement?.getAttribute('data-asset-body')).toBe('true');
    });
    await user.keyboard('改了');
    await user.click(document.querySelector('[data-asset-save="research"]')!);

    expect(write.mock.calls).toEqual([['skill', 'research', '原正文改了']]);
  });

  /*
   * 读不到正文却弹一个空编辑器是**会毁数据的**：用户点一下保存，那份资产就被
   * 一个空文件盖掉了。
   */
  it('正文读不到时不弹一个空编辑器', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'research' }]}
        onReadAsset={async () => undefined}
        onWriteAsset={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-connector-kind="skill"]')).not.toBeNull(),
    );
    await user.click(
      document.querySelector('[data-connector-kind="skill"][data-asset-id="research"]')!,
    );

    expect(document.querySelector('[data-asset-editor]')).toBeNull();
  });

  it('工作流点开不再走连接器流程档——那一档已经撤了', async () => {
    const read = vi.fn(async () => 'name: 走查\n');
    render(<ConnectorsPane workflows={['走查']} onReadAsset={read} onWriteAsset={vi.fn()} />);
    expect(document.querySelector('[data-tab="workflows"]')).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});
