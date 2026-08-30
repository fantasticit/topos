import type { UiServices } from '@topos/ui-extension';

/** 端口契约的最小交互实现；实际编辑器与Markdown接线另由App集成用例覆盖。 */
export const services: UiServices = {
  messageEditor: {
    mount(container, initial) {
      let input = initial;
      const editor = document.createElement('div');
      editor.setAttribute('contenteditable', 'true');
      editor.tabIndex = 0;
      editor.setAttribute('role', 'textbox');
      editor.setAttribute('aria-label', initial.label);
      editor.setAttribute('data-composer-input', 'true');
      editor.textContent = initial.text;
      editor.oninput = () => input.onChange(editor.textContent ?? '');
      editor.onkeydown = (event) => {
        if (input.onKey?.(event) === true) {
          event.preventDefault();
          return;
        }
        if (event.key === 'Enter' && input.submitOnEnter === true) {
          event.preventDefault();
          input.onSubmit?.();
        }
      };
      container.append(editor);
      queueMicrotask(() => input.onReady?.());
      return {
        update(next) {
          input = next;
          editor.setAttribute('contenteditable', String(next.editable !== false));
          if (editor.textContent !== next.text) {
            editor.textContent = next.text;
          }
        },
        focus() {
          editor.focus();
        },
        setText(text) {
          editor.textContent = text;
          input.onChange(text);
        },
        dispose() {
          editor.remove();
        },
      };
    },
  },
  markdown: {
    mount(container, input) {
      const update = (value: typeof input) => {
        container.textContent = value.text;
      };
      update(input);
      return {
        update,
        dispose() {
          container.replaceChildren();
        },
      };
    },
  },
};
