import { afterEach, expect, it, vi } from 'vitest';
import { modalViewportOf } from '@/app/shell/use-modal-viewport.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});
it.each(['main', 'onboarding', 'settings', 'collapsed', 'inactive-main'] as const)(
  '%s 使用实际可见的定位区域',
  (context) => {
    const shell = document.createElement('div');
    const content = document.createElement('main');
    content.dataset.modalAnchor = 'content';
    vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({
      left: 260,
      width: 940,
    } as DOMRect);
    shell.append(content);
    document.body.append(shell);
    if (context === 'onboarding') {
      shell.hidden = true;
    }
    if (context === 'settings') {
      shell.hidden = true;
      shell.setAttribute('inert', '');
    }
    if (context === 'collapsed') {
      delete content.dataset.modalAnchor;
    }
    if (context === 'inactive-main') {
      shell.setAttribute('inert', '');
    }
    const viewport = modalViewportOf(document);
    const left = context === 'main' || context === 'inactive-main' ? 260 : 0;
    expect(viewport.left).toBe(left);
    expect(viewport.width).toBe(window.innerWidth - left);
    expect(viewport.height).toBe(window.innerHeight);
    expect(viewport.left + viewport.width / 2).toBe((window.innerWidth + left) / 2);
  },
);
