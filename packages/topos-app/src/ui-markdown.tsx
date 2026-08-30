import { createUiReactRoot as createRoot } from '@topos/ui-extension/react';
import type { UiMarkdown, UiServicesFactory } from '@topos/ui-extension';
import { TranscriptExtensionContext } from './ui-transcript-context.js';

import { MarkdownBody } from './MarkdownBody.js';

export function createUiMarkdown(services?: UiServicesFactory): UiMarkdown {
  return {
    mount(container, input) {
      const root = createRoot(container);
      let disposed = false;
      root.render(
        <TranscriptExtensionContext.Provider value={{ services }}>
          <MarkdownBody text={input.text} live={input.live ?? false} />
        </TranscriptExtensionContext.Provider>,
      );
      return {
        update(next) {
          if (disposed) {
            throw new Error('Markdown 控件已释放');
          }
          root.render(
            <TranscriptExtensionContext.Provider value={{ services }}>
              <MarkdownBody text={next.text} live={next.live ?? false} />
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
export const uiMarkdown = createUiMarkdown();
