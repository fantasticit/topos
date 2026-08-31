import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UiMount } from '@topos/ui-extension';
import { MarkdownBody } from '@/MarkdownBody.js';
import { appUiExtensions } from '@/ui-extensions.js';
import { TranscriptExtensionContext } from '@/ui-transcript-context.js';

vi.mock('@topos/builtin-plugins/ui', () => ({ BUILTIN_UI_MODULES: [] }));

afterEach(() => {
  cleanup();
  appUiExtensions.disposeOwner('fixture');
});

describe('Markdown 围栏扩展', () => {
  it('会话围栏不会在无会话表面挂载，取得会话后才激活', () => {
    const mount = vi.fn();
    appUiExtensions.register('fixture', 'markdown.fence', {
      id: 'fixture:fence',
      key: 'fixture-ui',
      scope: 'session',
      mount,
    });
    const markdown = <MarkdownBody text={'```fixture-ui\n{}\n```'} live={false} />;
    const view = render(
      <TranscriptExtensionContext.Provider value={{ workspaceId: 'w1' }}>
        {markdown}
      </TranscriptExtensionContext.Provider>,
    );
    expect(mount).not.toHaveBeenCalled();
    expect(view.container.querySelector('pre')?.textContent).toBe('{}');
    view.rerender(
      <TranscriptExtensionContext.Provider value={{ workspaceId: 'w1', sessionId: 's1' }}>
        {markdown}
      </TranscriptExtensionContext.Provider>,
    );
    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ sessionId: 's1' }),
      expect.any(Object),
    );
    expect(view.container.querySelector('pre')).toBeNull();
  });
  it('mount 失败清理资源并恢复源码，未知语言仍使用普通代码块', () => {
    const dispose = vi.fn();
    appUiExtensions.register('fixture', 'markdown.fence', {
      id: 'fixture:fence',
      key: 'fixture-ui',
      mount(_container, _input, context) {
        context.onDispose?.(dispose);
        throw new Error('broken renderer');
      },
    });
    const view = render(
      <MarkdownBody
        text={'```fixture-ui\n{"value":1}\n```\n\n```unknown-ui\n{"value":2}\n```'}
        live={false}
      />,
    );
    expect(dispose).toHaveBeenCalledTimes(1);
    expect([...view.container.querySelectorAll('pre')].map((one) => one.textContent)).toEqual([
      '{"value":1}',
      '{"value":2}',
    ]);
  });
  it('流式增量复用挂载，定稿切树及撤销 owner 均清理旧实例', () => {
    const update = vi.fn();
    const dispose = vi.fn();
    const mount = vi.fn<UiMount>(() => ({ update, dispose }));
    appUiExtensions.register('fixture', 'markdown.fence', {
      id: 'fixture:fence',
      key: 'fixture-ui',
      mount,
    });
    const view = render(<MarkdownBody text={'```fixture-ui\n{"value":'} live />);
    expect(mount).toHaveBeenCalledTimes(1);
    expect(mount.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ live: true }));
    view.rerender(<MarkdownBody text={'```fixture-ui\n{"value":1}'} live />);
    expect(mount).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ code: '{"value":1}\n', live: true }),
    );
    expect(dispose).not.toHaveBeenCalled();
    view.rerender(<MarkdownBody text={'```fixture-ui\n{"value":1}\n```'} live={false} />);
    expect(mount).toHaveBeenCalledTimes(2);
    expect(mount.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({ code: '{"value":1}\n', live: false }),
    );
    expect(dispose).toHaveBeenCalledTimes(1);
    act(() => appUiExtensions.disposeOwner('fixture'));
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(view.container.querySelector('[data-plugin-view]')).toBeNull();
    expect(view.container.querySelector('pre')?.textContent).toContain('{"value":1}');
  });
  it('列表中的已注册围栏收到解析后的正文及真实会话作用域', () => {
    const mount = vi.fn();
    appUiExtensions.register('fixture', 'markdown.fence', {
      id: 'fixture:fence',
      key: 'fixture-ui',
      scope: 'session',
      mount,
    });
    const code = '{"items":[]}';
    const view = render(
      <TranscriptExtensionContext.Provider value={{ workspaceId: 'w1', sessionId: 's1' }}>
        <MarkdownBody text={`- 项目\n\n  \`\`\`fixture-ui\n  ${code}\n  \`\`\``} live={false} />
      </TranscriptExtensionContext.Provider>,
    );
    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      {
        code: `${code}\n`,
        language: 'fixture-ui',
        live: false,
        workspaceId: 'w1',
        sessionId: 's1',
      },
      expect.objectContaining({ owner: 'fixture' }),
    );
    expect(view.container.querySelector('li [data-plugin-view="fixture:fence"]')).not.toBeNull();
  });
});
