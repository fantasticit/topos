import { describe, expect, it } from 'vitest';

import { rememberComposerSendShortcut } from '@/app/composition/host-commands.js';
import { createFakeHost } from '../fake-host.js';

describe('保存发送快捷键', () => {
  it('把当前选择交给桌面宿主', async () => {
    const host = createFakeHost();

    await rememberComposerSendShortcut(host, 'enter');

    expect(host.calls).toContainEqual({
      method: 'desktop.remember-composer-shortcut',
      params: { shortcut: 'enter' },
    });
  });
});
