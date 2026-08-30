import { createUiReactRoot as createRoot } from '@topos/ui-extension/react';
import type { UiTextEditor } from '@topos/ui-extension';
import { AssetSourceEditor } from './AssetSourceEditor.js';

/** 保留宿主统一的逐行源码编辑语义，插件只掌握文本。 */
export const uiSourceEditor: UiTextEditor = {
  mount(container, input) {
    const root = createRoot(container);
    let disposed = false;
    root.render(<AssetSourceEditor text={input.text} onChange={input.onChange} />);
    return {
      update(next) {
        if (disposed) {
          throw new Error('源码编辑控件已释放');
        }
        root.render(<AssetSourceEditor text={next.text} onChange={next.onChange} />);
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
