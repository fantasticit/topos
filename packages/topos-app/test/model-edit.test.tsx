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

/**
 * **编辑不许把界面不认识的字段抹掉。**
 *
 * `ModelProfile` 上有 `fillUsage` / `contextWindow` / `usageScope`，而界面的
 * `ListedModel` 只有五个字段；`upsertModelProfile` 是**整条替换**。于是用户按提示
 * 在 `config.json` 里配好的补零字段、上下文窗口，在他点一次「修改」换密钥之后
 * 全部清空——界面上没有任何区别，而 `contextWindow` 是喂给上下文预算的。
 *
 * 改动前没有编辑入口，这条路撞不到；加了入口之后撞得到。
 */
const RICH = {
  id: 'p9',
  displayName: '手配过的',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'qwen3',
  apiKeySet: true,
  fillUsage: ['cacheWriteTokens'] as readonly string[],
  contextWindow: 128_000,
  usageScope: 'cache-included',
};

describe('编辑一份手配过的档案', () => {
  it('那几个界面不认识的字段原样留着', async () => {
    const user = userEvent.setup();
    const saved: Record<string, unknown>[] = [];
    render(
      <ModelCenter
        models={[RICH]}
        onSaveModel={(draft) => {
          saved.push(draft);
        }}
      />,
    );

    await user.click(document.querySelector('[data-model-edit="p9"]') as HTMLElement);
    await user.click(document.querySelector('[data-model-save]') as HTMLElement);

    expect(saved[0]?.fillUsage).toEqual(['cacheWriteTokens']);
    expect(saved[0]?.contextWindow).toBe(128_000);
    expect(saved[0]?.usageScope).toBe('cache-included');
  });

  it('新增时不凭空造出这几个字段——它们是"这份档案配过什么"，不是缺省', async () => {
    const user = userEvent.setup();
    const saved: Record<string, unknown>[] = [];
    render(
      <ModelCenter
        models={[RICH]}
        onSaveModel={(draft) => {
          saved.push(draft);
        }}
      />,
    );

    await user.click(document.querySelector('[data-model-add]') as HTMLElement);
    await user.clear(document.querySelector('[data-model-name]') as HTMLElement);
    await user.keyboard('新模型');
    await user.click(document.querySelector('[data-model-save]') as HTMLElement);

    expect(saved[0]?.contextWindow).toBeUndefined();
    expect(saved[0]?.usageScope).toBeUndefined();
  });
});

/**
 * **密钥留空即不动它。**
 *
 * 不删掉那个字段就会发 `apiKey: ''`，而 `upsertModelProfile` 只判 `!== undefined`
 * → `secrets[id] = ''` → `nonEmpty('')` 为假：**一次只改模型名的操作把密钥清了**。
 * 注释里把这个风险写清楚了，唯独没有用例钉住它（变异检验实测：去掉那个守卫，
 * 原来四条全绿）。
 */
describe('改别的、不碰密钥', () => {
  it('草稿里压根不带 apiKey，而不是带一个空串', async () => {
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
    await user.clear(document.querySelector('[data-model-name]') as HTMLElement);
    await user.keyboard('换个名字');
    await user.click(document.querySelector('[data-model-save]') as HTMLElement);

    expect('apiKey' in (saved[0] ?? {})).toBe(false);
  });

  it('真填了密钥就带上——上一条不是把密钥这条路整个关掉了', async () => {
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
    // antd 的 `Input.Password` 把 `data-*` 放在外层包装上，真正的输入框在里面。
    const key = (document.querySelector('[data-model-key] input') ??
      document.querySelector('input[data-model-key]')) as HTMLElement;
    await user.click(key);
    await user.keyboard('sk-新密钥');
    await user.click(document.querySelector('[data-model-save]') as HTMLElement);

    expect(saved[0]?.apiKey).toBe('sk-新密钥');
  });
});

/**
 * **端点填错的时候，保存这条路要是走不通的。**
 *
 * 此前只判空串，于是 `api.example` 这类非空但解析不了的写法存得进去，直到第一次
 * 真的发请求才炸成一条光秃秃的 `Invalid URL`——不说是哪个字段、哪个档案、
 * 期望长什么样。实测就是这么现形的：用户配了一个自定义档案，界面上一条红条，
 * 而他无从知道该去改哪儿。
 *
 * 判据是**保存真的发不出去**（`onSaveModel` 一次都没被叫），不是"按钮上有个属性"：
 * 后者在按钮换个实现时就失效，而这条性质与实现无关。
 */
describe('端点填错时存不进去', () => {
  /*
   * 端点得是**任何预设都对不上的**那种：`providerIdOf` 按端点反查提供方，对上预设
   * 就不是"自定义"，而端点输入框只在自定义下可编辑（预设的端点由提供方定，
   * 用户改不了，那时也没有填错的机会）。
   */
  const CUSTOM = {
    id: 'pc',
    displayName: '自配的',
    baseUrl: 'http://127.0.0.1:9/v1',
    model: 'm1',
    apiKeySet: true,
  };

  async function saveWith(value: string): Promise<Record<string, unknown>[]> {
    const user = userEvent.setup();
    const saved: Record<string, unknown>[] = [];
    render(
      <ModelCenter
        models={[CUSTOM]}
        onSaveModel={(draft) => {
          saved.push(draft);
        }}
      />,
    );
    await user.click(document.querySelector('[data-model-edit="pc"]') as HTMLElement);
    const url = document.querySelector('[data-model-base-url]') as HTMLInputElement;
    await user.clear(url);
    await user.type(url, value);
    await user.click(document.querySelector('[data-model-save]') as HTMLElement);
    return saved;
  }

  it('非空但解析不了的地址，点保存一次都发不出去', async () => {
    for (const value of ['api.example', '127.0.0.1:1234', '/v1']) {
      cleanup();

      expect(await saveWith(value), `${value} 不该存得进去`).toEqual([]);
    }
  });

  /**
   * 对照。没有它的话，上面那条在"保存整个坏了"时也成立——而那正是变异检验
   * 第一轮杀不死的原因：既有用例里一个坏地址的场景都没有。
   */
  it('地址正常时照样存得进去', async () => {
    expect(await saveWith('http://127.0.0.1:11434/v1')).toHaveLength(1);
  });
});
