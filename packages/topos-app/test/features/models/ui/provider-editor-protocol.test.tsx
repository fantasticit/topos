import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import type { ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import { ProviderEditor } from '@/features/models/ui/provider-editor.js';

afterEach(cleanup);

function editing(protocol: ListedModelChannel['protocol']): ListedModelChannel {
  return {
    id: 'c1',
    displayName: '既有来源',
    providerId: 'custom',
    protocol,
    baseUrl: 'http://127.0.0.1:9000',
    auth: 'bearer',
    apiKeySet: false,
  };
}

async function savedProtocol(protocol: ListedModelChannel['protocol']): Promise<unknown> {
  const onSave = vi.fn(async (_draft: Record<string, unknown>) => ({ id: 'c1' }));
  const channel = editing(protocol);
  render(
    <ProviderEditor
      channels={[channel]}
      editing={channel}
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onSave={onSave}
    />,
  );
  const submit = document.querySelector<HTMLButtonElement>('[role="dialog"] form [type="submit"]');
  await userEvent.setup().click(submit ?? screen.getAllByRole('button').at(-1)!);
  return onSave.mock.calls[0]?.[0].protocol;
}

it('编辑既有来源时沿用它的线上协议', async () => {
  expect(await savedProtocol('anthropic-messages')).toBe('anthropic-messages');
  cleanup();
  expect(await savedProtocol('openai-compatible')).toBe('openai-compatible');
});
