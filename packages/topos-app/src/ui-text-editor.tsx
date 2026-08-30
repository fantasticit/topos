import { createUiReactRoot as createRoot } from '@topos/ui-extension/react';
import type { UiTextEditor } from '@topos/ui-extension';

import { MentionTextArea } from './MentionTextArea.js';

/** 插件复用宿主的富文本输入实现，但不接触 React 或编辑器实例。 */
export const uiTextEditor: UiTextEditor = {
  mount(container, input) {
    const root = createRoot(container);
    let disposed = false;
    root.render(<MentionTextArea {...input} />);
    return {
      update(next) {
        if (disposed) {
          throw new Error('文本编辑控件已释放');
        }
        root.render(<MentionTextArea {...next} />);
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
