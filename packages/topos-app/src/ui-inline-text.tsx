import { createUiReactRoot as createRoot } from '@topos/ui-extension/react';
import type { UiMarkdown, UiServicesFactory } from '@topos/ui-extension';
import { MentionText } from './MentionText.js';
import { TranscriptExtensionContext } from './ui-transcript-context.js';

/** 短语渲染复用宿主的引用芯片，不向插件暴露编辑器或 React 实例。 */
export function createUiInlineText(services?: UiServicesFactory): UiMarkdown {
  return {
    mount(container, input) {
      const root = createRoot(container);
      let disposed = false;
      root.render(
        <TranscriptExtensionContext.Provider value={{ services }}>
          <MentionText text={input.text} />
        </TranscriptExtensionContext.Provider>,
      );
      return {
        update(next) {
          if (disposed) {
            throw new Error('行内文本控件已释放');
          }
          root.render(
            <TranscriptExtensionContext.Provider value={{ services }}>
              <MentionText text={next.text} />
            </TranscriptExtensionContext.Provider>,
          );
        },
        dispose() {
          if (!disposed) {
            disposed = true;
            root.unmount();
          }
        },
      };
    },
  };
}
export const uiInlineText = createUiInlineText();
