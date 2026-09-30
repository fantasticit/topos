import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

function distributedConnectorIds(): string[] {
  const policy = JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../../../../distribution/topos-plugin-bundles.json', import.meta.url)),
      'utf8',
    ),
  ) as { profiles?: { desktop?: { plugins?: { package?: unknown }[] } } };
  return (policy.profiles?.desktop?.plugins ?? [])
    .map((selection) => selection.package)
    .filter(
      (packageName): packageName is string =>
        typeof packageName === 'string' && packageName.startsWith('@topos/connector-'),
    )
    .map((packageName) => packageName.slice('@topos/connector-'.length));
}

it('通用控制面与客户端工厂不识别具体平台，平台依赖仅由组合根装配', () => {
  const connectorIds = distributedConnectorIds();
  for (const file of [
    'mcp-rpc.ts',
    'connectors/managed-tools.ts',
    'mcp-connectors/setup-rpc.ts',
    'mcp-connectors/state.ts',
  ]) {
    const source = readFileSync(
      fileURLToPath(new URL(`../../src/${file}`, import.meta.url)),
      'utf8',
    );
    for (const connectorId of connectorIds) {
      expect(source).not.toContain(connectorId);
    }
  }
});
