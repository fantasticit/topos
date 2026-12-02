import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { installLocalUpdateAccess, installLocalUpdateTrust } from '@/update-preparation.js';
import { withManagementHost } from '@test/plugin-management-support.js';
it('真实 RPC 对同一连接的制品重验签名；换信任根或改字节后不沿用验证', async () => {
  await withManagementHost(async (host, home) => {
    const bytes = Buffer.from('离线发行制品');
    const file = path.join(home, 'package');
    await writeFile(file, bytes);
    installLocalUpdateAccess(host, { resolve: async () => file });
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const policy = {
      applicationId: 'desktop',
      platform: process.platform,
      arch: process.arch,
      protocolMajor: 2,
      keys: new Map([['release', publicKey]]),
    };
    installLocalUpdateTrust(host, policy);
    const call = (method: string, params = {}) =>
      dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
    const inspected = await call('local-update.inspect', { fileToken: 'native-selection' });
    if (!('result' in inspected)) {
      throw new Error('检查未返回候选');
    }
    const { candidateId } = inspected.result as { candidateId: string };
    const payload = JSON.stringify({
      schemaVersion: 1,
      applicationId: 'desktop',
      version: '2.0.0',
      platform: process.platform,
      arch: process.arch,
      protocolMajor: 2,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
    });
    const envelope = {
      keyId: 'release',
      payload,
      signature: sign(null, Buffer.from(payload), privateKey).toString('base64'),
    };
    expect(await call('local-update.verify', { candidateId, envelope })).toHaveProperty(
      'result.authenticity',
      'verified',
    );
    expect(
      await call('update-preparation.schedule', {
        candidateId,
        revision: 0,
        schedule: 'when-idle',
      }),
    ).not.toHaveProperty('result.blockers', expect.arrayContaining(['authenticity-unavailable']));
    installLocalUpdateTrust(host, { ...policy, keys: new Map() });
    expect(await call('update-preparation.read')).toHaveProperty(
      'result.blockers',
      expect.arrayContaining(['authenticity-unavailable', 'installer-unavailable']),
    );
    await writeFile(file, '被替换的内容');
    expect(await call('local-update.verify', { candidateId, envelope })).toHaveProperty(
      'error.data.code',
      'UPDATE_FILE_CHANGED',
    );
  });
});
