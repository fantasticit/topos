/**
 * **配好的模型要改得动。**
 *
 * `ModelCenter` 把已保存的档案画成一张纯展示的卡片：没有点击、没有编辑入口，
 * 而 `ModelEditor` 只由「添加模型」打开、且总是从空白开始。于是端点填错一个字符、
 * 密钥过期、想换个模型名——**一条路都没有**，用户只能去手改 `config.json`
 * （而那份文件一旦手改坏，之前那条修复才让它不至于连密钥一起丢）。
 *
 * 判据落在**改完之后交出去的那份草稿**上：它必须带着原来的 id（否则是新增一条，
 * 而不是修改），并且带着用户改过的值。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ModelCenter } from '@/ModelCenter.js';

afterEach(cleanup);

const SAVED = {
  id: 'p1',
  displayName: 'deepseek-v4-flash',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'deepseek-v4-flash',
  apiKeySet: true,
};

describe('已保存的模型', () => {
  it('点得开编辑', async () => {
    const user = userEvent.setup();
    render(<ModelCenter models={[SAVED]} />);

    await user.click(document.querySelector('[data-model-edit="p1"]') as HTMLElement);

    expect(document.querySelector('[data-model-editor]')).not.toBeNull();
  });

  it('编辑器里带着原来的值，不是一张空白表', async () => {
    const user = userEvent.setup();
    render(<ModelCenter models={[SAVED]} />);

    await user.click(document.querySelector('[data-model-edit="p1"]') as HTMLElement);

    expect((document.querySelector('[data-model-name]') as HTMLInputElement).value).toBe(
      'deepseek-v4-flash',
    );
    expect((document.querySelector('[data-model-id]') as HTMLInputElement).value).toBe('p1');
  });

  it('改完保存交出去的是**同一条**档案，不是新增一条', async () => {
    const user = userEvent.setup();
    const saved: Record<string, unknown>[] = [];
    render(
      <ModelCenter
        models={[SAVED]}
        onSaveModel={(draft) => {
          saved.push(draft);
        }}
      />,
    );

    await user.click(document.querySelector('[data-model-edit="p1"]') as HTMLElement);
    const name = document.querySelector('[data-model-name]') as HTMLInputElement;
    await user.clear(name);
    await user.keyboard('换个模型名');
    await user.click(document.querySelector('[data-model-save]') as HTMLElement);

    expect(saved).toHaveLength(1);
    expect(saved[0]?.id).toBe('p1');
    expect(saved[0]?.model).toBe('换个模型名');
  });

  it('新增仍然是新增——上面几条不是把"添加"改成了"改第一条"', async () => {
    const user = userEvent.setup();
    render(<ModelCenter models={[SAVED]} />);

    await user.click(document.querySelector('[data-model-add]') as HTMLElement);

    expect((document.querySelector('[data-model-name]') as HTMLInputElement).value).toBe('');
    expect((document.querySelector('[data-model-id]') as HTMLInputElement).value).not.toBe('p1');
  });
});
