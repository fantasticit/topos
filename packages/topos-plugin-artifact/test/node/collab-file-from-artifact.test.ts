import { expect, it, vi } from 'vitest';

import { createCollabClient } from '@/node/collab-client.js';
import { handleCollabControl } from '@/node/collab-control.js';

vi.mock('@/node/library-query.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  workspaceIdOf: () => 'workspace-1',
  libraryForControl: () => ({}),
  retrieveArtifact: async () => ({
    name: '成果.md',
    mediaType: 'text/markdown',
    bytes: Buffer.from('成果').toString('base64'),
  }),
}));

it('本地产物以原件内容存入当前账号云端资料', async () => {
  const requests: Array<{ url: string; body: string | undefined }> = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(input), body: init?.body?.toString() });
    return Response.json(
      String(input).endsWith('/login')
        ? { token: 'private-token' }
        : {
            id: 'cloud-1',
            name: '成果.md',
            version: 1,
          },
    );
  });
  const client = createCollabClient(fetcher);
  const context = { home: '/tmp/topos-artifact-upload', userId: 'user-1' };
  await handleCollabControl(client, context, 'collab.login', {
    url: 'http://127.0.0.1:8787',
    email: 'me@localhost',
    password: 'long-secret-password',
  });
  const result = await handleCollabControl(client, context, 'collab.files.from-artifact', {
    id: 'artifact-1',
    workspaceId: 'workspace-1',
    onConflict: 'error',
  });
  expect(result).toMatchObject({ id: 'cloud-1', version: 1 });
  expect(requests.at(-1)?.url).toBe('http://127.0.0.1:8787/v1/files');
  expect(JSON.parse(requests.at(-1)?.body ?? '{}') as unknown).toMatchObject({
    name: '成果.md',
    mediaType: 'text/markdown',
    data: Buffer.from('成果').toString('base64'),
    onConflict: 'error',
  });
});
