import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, scopedDocuments } from '@topos/plugin-node-api';
import { inspectPublicKey } from './public-keys.js';
export const SSH_METHODS = [
  'ssh-config.list',
  'ssh-config.save',
  'ssh-config.remove',
  'public-key.inspect',
  'ssh.availability',
] as const;
interface HostDraft {
  label: string;
  hostname: string;
  port: number;
  username: string;
  publicKey?: string;
  deleted?: boolean;
}
export const sshControl = controlContribution(
  SSH_METHODS,
  async (c, method, p) => {
    if (method === 'ssh.availability') {
      return {
        state: 'unconnected',
        localConfiguration: true,
        remoteExecution: false,
        keyGeneration: false,
        reason: 'remote-service-unconnected',
      };
    }
    if (method === 'public-key.inspect') {
      return inspectPublicKey(requiredString(p, 'publicKey'));
    }
    const store = scopedDocuments<HostDraft>(c, 'ssh-configuration');
    if (method === 'ssh-config.list') {
      return {
        state: 'unconnected',
        hosts: (await store.list()).filter((x) => !x.document.value.deleted),
      };
    }
    const id = requiredString(p, 'id');
    const expectedRevision = Number(p.expectedRevision);
    if (method === 'ssh-config.remove') {
      const previous = await store.read(id);
      if (previous === null) {
        return { deleted: false };
      }
      await store.write(id, expectedRevision, { ...previous.value, deleted: true });
      return { deleted: true };
    }
    if (method !== 'ssh-config.save') {
      throw new ControlError('UNKNOWN_METHOD', '当前主机操作不可用。');
    }
    const hostname = requiredString(p, 'hostname');
    const username = requiredString(p, 'username');
    const port = Number(p.port);
    if (
      !/^(?:[A-Za-z0-9]|\[)[^\s/@\\]*$/u.test(hostname) ||
      hostname.length > 253 ||
      !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/u.test(username) ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      throw new ControlError('INVALID_PARAMS', '主机地址、用户名或端口无效，请检查后重试。');
    }
    const publicKey =
      p.publicKey === undefined
        ? undefined
        : inspectPublicKey(requiredString(p, 'publicKey')).publicKey;
    return {
      state: 'unconnected',
      ...(await store.write(id, expectedRevision, {
        label: requiredString(p, 'label'),
        hostname,
        username,
        port,
        ...(publicKey === undefined ? {} : { publicKey }),
      })),
    };
  },
  { dataScope: 'user' },
);
