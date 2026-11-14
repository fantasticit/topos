import { describe, expect, it, vi } from 'vitest';

import { readRepositoryItems } from '@/reader.js';

const issue = { number: 9, title: '同步问题', state: 'open', body: '步骤' };
const pull = { ...issue, number: 10, pull_request: {}, head: { sha: 'a'.repeat(40) } };
const config = {
  transport: 'stdio' as const,
  env: { GITHUB_TOKEN: { source: 'literal' as const, value: 'test-token' } },
};

describe('GitHub 仓库读取', () => {
  it('过滤混在 Issue API 里的 PR，保留分页并拒绝跳转', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify([issue, pull]), {
        headers: { link: '<https://api.github.com/repos/acme/sync/issues?page=2>; rel="next"' },
      }),
    );
    const result = await readRepositoryItems(
      config,
      { repo: 'acme/sync', kind: 'issues', page: 1 },
      undefined,
      send,
    );
    expect(result).toMatchObject({ items: [{ number: 9 }], more: true });
    expect(send.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
    expect(JSON.stringify(result)).not.toContain('test-token');
  });

  it('PR 详情提供源提交，且不信任 API 返回的外链', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ ...pull, html_url: 'https://attacker.com/' })),
      );
    await expect(
      readRepositoryItems(
        config,
        { repo: 'acme/sync', kind: 'pulls', number: 10 },
        undefined,
        send,
      ),
    ).resolves.toMatchObject({
      number: 10,
      head: 'a'.repeat(40),
      url: 'https://github.com/acme/sync/pull/10',
    });
  });
});
