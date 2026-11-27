import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelFavoritesSection } from '@/features/models/ui/ModelFavoritesSection.js';
import { ModelSettingsProvider } from '@/features/models/application/model-settings-context.js';
afterEach(cleanup);
it('缺失来源的收藏可按原身份移除，不绑定同名模型或触发模型选择', async () => {
  const run = vi.fn(async (method: string) =>
    method === 'model.favorites.list'
      ? {
          revision: 6,
          items: [
            {
              profileId: 'original',
              modelId: 'model',
              sourceKey: 'old-source',
              parameters: {},
              availability: 'missing',
            },
          ],
        }
      : { revision: 7, items: [] },
  );
  render(
    <ModelSettingsProvider value={{ run, models: [], channels: [], currentModelId: null }}>
      <ModelFavoritesSection />
    </ModelSettingsProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /移\s*除/ }));
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('model.favorites.save', {
      revision: 6,
      profileId: 'original',
      parameters: {},
      remove: true,
    }),
  );
  expect(run.mock.calls.some(([method]) => method === 'model.select')).toBe(false);
});
