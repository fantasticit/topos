import { useRef, useState } from 'react';
import type { AutomationPort } from '../application/use-automation.js';
import { AutomationTemplatePage } from './AutomationTemplatePage.js';

/** 模板浏览不销毁宿主草稿；返回后恢复真实入口的焦点。 */
export function useTemplateNavigation(
  port: AutomationPort,
  editorAvailable: boolean,
  onUnavailable: () => void,
) {
  const [open, setOpen] = useState(false);
  const origin = useRef<HTMLElement | null>(null);
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => {
      const target = origin.current?.isConnected
        ? origin.current
        : document.querySelector<HTMLElement>(
            '[data-automation-template-link], [data-automation-templates]',
          );
      target?.focus();
    });
  };
  return {
    open: () => {
      origin.current = document.activeElement as HTMLElement;
      setOpen(true);
    },
    page: open ? (
      <AutomationTemplatePage
        onBack={close}
        onSelect={(template) => {
          if (port.editing !== undefined && !port.editing.existing) {
            port.editing.onChange({
              ...port.editing.draft,
              ...template.draft,
              execution: template.draft.execution,
              binding: template.draft.binding,
              precheck: template.draft.precheck,
            });
          } else if (editorAvailable && port.onNew !== undefined) {
            port.onNew(template.draft);
          } else {
            onUnavailable();
          }
          close();
        }}
      />
    ) : null,
  };
}
