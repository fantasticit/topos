import { arrayOf, fail, objectOf, rejectUnknown, stringOf } from './manifest-fields.js';
import type { PluginProtocolVersion } from './types.js';

export function networkOf(value: unknown, protocol: PluginProtocolVersion) {
  if (protocol.major === 1 && protocol.minor < 11) {
    return fail('toposPlugin.network 需要协议至少为 1.11。');
  }
  const raw = objectOf(value, 'toposPlugin.network');
  rejectUnknown(raw, ['hosts'], 'toposPlugin.network');
  const hosts = arrayOf(raw.hosts, 'toposPlugin.network.hosts').map((one) =>
    stringOf(one, 'toposPlugin.network.hosts[]'),
  );
  const normalized = hosts.map((host) => {
    let url: URL;
    try {
      url = new URL(`https://${host}`);
    } catch {
      return fail('toposPlugin.network.hosts 包含无效域名。');
    }
    if (
      host.includes('*') ||
      url.host !== host.toLowerCase() ||
      url.pathname !== '/' ||
      url.username ||
      url.password
    ) {
      return fail('toposPlugin.network.hosts 必须是精确域名，可包含端口。');
    }
    return url.host;
  });
  if (normalized.length > 100 || new Set(normalized).size !== normalized.length) {
    return fail('toposPlugin.network.hosts 不得重复或超过 100 项。');
  }
  return Object.freeze({ hosts: Object.freeze(normalized) });
}
