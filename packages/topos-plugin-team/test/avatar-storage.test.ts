import { describe, expect, it } from 'vitest';

import { saveAgentAvatar, saveTeamAvatar } from '@/node/avatar-storage.js';

import { makeAgentFixture } from './support/agent-fixture.js';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function upload(mediaType = 'image/png', bytes = PNG): Record<string, unknown> {
  return { mediaType, bytes };
}

describe('团队插件的头像存储', () => {
  it('Agent 与小队头像进入对象库，并返回各自既有的引用形状', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    try {
      await expect(saveAgentAvatar(fixture.workspace, 'quality-agent', upload())).resolves.toMatch(
        /^avatars\/topos-blob-v1-[A-Za-z0-9_-]+\.png$/u,
      );
      await expect(saveTeamAvatar(fixture.workspace, 'quality-team', upload())).resolves.toMatch(
        /^topos-blob-v1-[A-Za-z0-9_-]+\.png$/u,
      );
    } finally {
      await fixture.cleanup();
    }
  });

  it('拒绝不支持的格式、超限字节和路径式标识', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    try {
      await expect(
        saveAgentAvatar(fixture.workspace, 'quality-agent', upload('image/svg+xml')),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS', rpcCode: -32602 });
      await expect(
        saveAgentAvatar(
          fixture.workspace,
          'quality-agent',
          upload('image/png', Buffer.alloc(512 * 1024 + 1).toString('base64')),
        ),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS', rpcCode: -32602 });
      await expect(saveAgentAvatar(fixture.workspace, '../escape', upload())).rejects.toMatchObject(
        { code: 'INVALID_PARAMS', rpcCode: -32602 },
      );
    } finally {
      await fixture.cleanup();
    }
  });

  it('512 KB 边界值仍可保存', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    try {
      await expect(
        saveAgentAvatar(
          fixture.workspace,
          'quality-agent',
          upload('image/webp', Buffer.alloc(512 * 1024).toString('base64')),
        ),
      ).resolves.toMatch(/\.webp$/u);
    } finally {
      await fixture.cleanup();
    }
  });
});
