/**
 * **代码高亮插件：同一个接口，shiki 核心用到时才加载。**
 *
 * `@streamdown/code` 在文件开头静态引入 shiki，并当场建好正则引擎与语言别名表，于是
 * shiki 核心进了首屏主包（实测 194 KB，未压缩）。这里换成同接口的包装：语言能不能认
 * 这件事**同步**答（Streamdown 据此决定一个代码块走不走高亮，答错了第一批代码块就只能
 * 以纯文本出现），真正上色时才 `import('@streamdown/code')`。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const real = vi.hoisted(() => ({
  created: 0,
  highlight: vi.fn((_options: unknown, _callback?: (result: unknown) => void): unknown => null),
}));

vi.mock('@streamdown/code', () => ({
  createCodePlugin: () => {
    real.created += 1;
    return {
      name: 'shiki',
      type: 'code-highlighter',
      getThemes: () => ['github-light', 'github-dark'],
      getSupportedLanguages: () => [],
      supportsLanguage: () => true,
      highlight: real.highlight,
    };
  },
}));

const { createLazyCodePlugin } = await import('@/shared/ui/lazy-code-plugin.js');

beforeEach(() => {
  real.highlight.mockClear();
});

const OPTIONS = {
  code: 'const a = 1;',
  language: 'ts' as const,
  themes: ['github-light', 'github-dark'] as ['github-light', 'github-dark'],
};

describe('createLazyCodePlugin', () => {
  it('语言认不认得同步答，别名也认', () => {
    const plugin = createLazyCodePlugin({ themes: ['github-light', 'github-dark'] });
    expect(plugin.supportsLanguage('typescript' as never)).toBe(true);
    expect(plugin.supportsLanguage('ts' as never)).toBe(true);
    expect(plugin.supportsLanguage(' JS ' as never)).toBe(true);
    expect(plugin.supportsLanguage('no-such-language' as never)).toBe(false);
    expect(plugin.getSupportedLanguages()).toContain('python');
    expect(plugin.getThemes()).toEqual(['github-light', 'github-dark']);
    expect(real.created).toBe(0);
  });

  it('第一次上色先答「还没好」，加载完经回调交出结果', async () => {
    const plugin = createLazyCodePlugin({ themes: ['github-light', 'github-dark'] });
    const tokens = { tokens: [] };
    real.highlight.mockImplementationOnce(
      (_options: unknown, callback?: (result: unknown) => void) => {
        queueMicrotask(() => callback?.(tokens));
        return null;
      },
    );
    const callback = vi.fn();
    expect(plugin.highlight(OPTIONS, callback)).toBeNull();
    await vi.waitFor(() => expect(callback).toHaveBeenCalledWith(tokens));
  });

  it('真插件当场就答得出（命中缓存）时，也经回调交出去', async () => {
    const plugin = createLazyCodePlugin({ themes: ['github-light', 'github-dark'] });
    const cached = { tokens: [['cached']] };
    real.highlight.mockReturnValueOnce(cached);
    const callback = vi.fn();
    expect(plugin.highlight(OPTIONS, callback)).toBeNull();
    await vi.waitFor(() => expect(callback).toHaveBeenCalledWith(cached));
  });

  it('加载完之后直接走真插件，同步结果原样交回', async () => {
    const plugin = createLazyCodePlugin({ themes: ['github-light', 'github-dark'] });
    plugin.highlight(OPTIONS);
    await vi.waitFor(() => expect(real.highlight).toHaveBeenCalled());
    const ready = { tokens: [['ready']] };
    real.highlight.mockReturnValueOnce(ready);
    expect(plugin.highlight(OPTIONS)).toBe(ready);
  });
});
