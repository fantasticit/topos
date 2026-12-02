import { useLayoutEffect } from 'react';

/** 引导存在时底层工作台不可聚焦；嵌套的模型编辑弹窗仍使用其自身焦点域。 */
export function useOnboardingFocus(open: boolean): void {
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const shell = document.querySelector<HTMLElement>('[data-shell]');
    const previousInert = shell?.inert ?? false;
    const previousFocus = document.activeElement;
    if (shell !== null) {
      shell.inert = true;
    }
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') {
        return;
      }
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(
        (one) => !one.hidden && one.getClientRects().length > 0,
      );
      const dialog = dialogs.at(-1);
      const controls =
        dialog === undefined
          ? []
          : [
              ...dialog.querySelectorAll<HTMLElement>(
                'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
              ),
            ].filter((one) => one.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (first === undefined || last === undefined) {
        return;
      }
      if (
        !dialog?.contains(document.activeElement) ||
        (event.shiftKey && document.activeElement === first) ||
        (!event.shiftKey && document.activeElement === last)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (shell !== null) {
        shell.inert = previousInert;
      }
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [open]);
}
