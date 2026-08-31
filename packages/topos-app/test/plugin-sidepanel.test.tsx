import { fireEvent, render, cleanup } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { UiSidePanelState } from '@topos/ui-extension';
import { PluginTranscriptLayout } from '@/PluginTranscriptLayout.js';
import { appUiExtensions } from '@/ui-extensions.js';

afterEach(() => {
  cleanup();
  appUiExtensions.disposeOwner('fixture-panel');
});
it('通用侧栏保留开关、键盘宽度调节与卸载回退', () => {
  appUiExtensions.register('fixture-panel', 'transcript.aside', {
    id: 'fixture-panel:main',
    region: 'sidepanel',
    mount(container, input) {
      let panel = (input as { panel: UiSidePanelState }).panel;
      panel.setAvailable(true);
      const button = document.createElement('button');
      button.dataset.panelToggle = 'true';
      button.onclick = () => (panel.isOpen ? panel.close() : panel.open());
      container.append(button);
      return {
        update(value) {
          panel = (value as { panel: UiSidePanelState }).panel;
        },
        dispose() {
          button.remove();
        },
      };
    },
  });
  const view = render(
    <PluginTranscriptLayout input={{ workspaceId: 'w', sessionId: 's' }}>
      <div data-conversation="true" />
    </PluginTranscriptLayout>,
  );
  fireEvent.click(view.container.querySelector('[data-panel-toggle]')!);
  const separator = view.container.querySelector('[role="separator"]')!;
  expect(separator).not.toBeNull();
  fireEvent.keyDown(separator, { key: 'Home' });
  expect(separator.getAttribute('aria-valuenow')).toBe('320');
  fireEvent.keyDown(separator, { key: 'ArrowLeft' });
  expect(separator.getAttribute('aria-valuenow')).toBe('344');
  fireEvent.click(view.container.querySelector('[data-panel-toggle]')!);
  expect(view.container.querySelector('[role="separator"]')).toBeNull();
});
