import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { emptyStats } from '@topos/core/observability';
import { ProfileCenter } from '@/ProfileCenter.js';
afterEach(cleanup);
it('插件统计失败不可被当作零使用量，界面明确标记不完整', async () => {
  render(
    <ProfileCenter
      onLoad={async () => ({
        workspaces: 1,
        conversations: 1,
        stats: {
          ...emptyStats(),
          pluginIssues: [
            { owner: 'fixture', id: 'summary', code: 'PROJECTION_FAILED', detail: 'bad' },
          ],
        },
      })}
    />,
  );
  await waitFor(() =>
    expect(
      document
        .querySelector('[data-plugin-statistics-issues]')
        ?.getAttribute('data-plugin-statistics-issues'),
    ).toBe('1'),
  );
});
