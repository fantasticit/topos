/**
 * 授权弹窗按预览里的绑定方式展示：入口绑定只认路径，不展示文件摘要；内容绑定照旧展示摘要，
 * 供用户核对。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { useProcessGrantPrompt } from '@/app/routing/plugin-surface-process-grants.js';

afterEach(cleanup);

const ENTRY_DIGEST = 'e'.repeat(64);
const CONTENT_DIGEST = 'c'.repeat(64);

function offer(binding: 'entry' | 'content' | undefined, digest: string, path: string) {
  return {
    path,
    sha256: `sha256:${digest}`,
    ...(binding === undefined ? {} : { binding }),
    cwdKinds: ['user-home'],
    network: false,
    alreadyGranted: false,
  };
}

function Prompt({ offers }: { readonly offers: readonly unknown[] }) {
  const [bridge] = useState(() => ({
    call: async (method: string) =>
      method === 'plugin.process-grants.preview' ? { token: 'token', offers } : {},
  }));
  const { authorize, dialog } = useProcessGrantPrompt(bridge, '@fixture/owner', true);
  useEffect(() => {
    void authorize([{ requestId: 'check', executableId: 'worker', command: 'worker' }]);
  }, [authorize]);
  return <>{dialog}</>;
}

async function shown(offers: readonly unknown[]): Promise<string> {
  await act(async () => {
    render(<Prompt offers={offers} />);
  });
  await waitFor(() => expect(document.querySelectorAll('dl').length).toBe(offers.length));
  return document.body.textContent ?? '';
}

describe('授权弹窗按绑定方式展示程序', () => {
  it('入口绑定不展示文件摘要，只给出入口路径', async () => {
    const text = await shown([offer('entry', ENTRY_DIGEST, '/home/user/.local/bin/worker')]);

    expect(text).toContain('/home/user/.local/bin/worker');
    expect(text).not.toContain(ENTRY_DIGEST);
  });

  it('内容绑定与未标绑定方式的预览照旧展示文件摘要', async () => {
    const text = await shown([
      offer('content', CONTENT_DIGEST, '/usr/local/bin/worker'),
      offer(undefined, ENTRY_DIGEST, '/usr/bin/worker'),
    ]);

    expect(text).toContain(CONTENT_DIGEST);
    expect(text).toContain(ENTRY_DIGEST);
  });

  it('混合预览里只隐去入口绑定那一项的摘要', async () => {
    const text = await shown([
      offer('entry', ENTRY_DIGEST, '/home/user/.local/bin/worker'),
      offer('content', CONTENT_DIGEST, '/usr/local/bin/helper'),
    ]);

    expect(text).not.toContain(ENTRY_DIGEST);
    expect(text).toContain(CONTENT_DIGEST);
  });
});
