import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../../..');

interface Executable {
  readonly id: string;
  readonly source: string;
  readonly permissions: unknown;
}

it('外部 Agent 的发行进程上限与插件检查、任务声明逐项一致', () => {
  const manifest = JSON.parse(
    readFileSync(path.join(ROOT, 'packages/topos-plugin-external-agent/package.json'), 'utf8'),
  ).toposPlugin as {
    readonly runtime: {
      readonly nativeCapabilities: readonly {
        readonly requestId: string;
        readonly executables: readonly Executable[];
      }[];
    };
  };
  const distribution = JSON.parse(
    readFileSync(path.join(ROOT, 'distribution/topos-plugin-bundles.json'), 'utf8'),
  ) as {
    readonly profiles: {
      readonly desktop: {
        readonly plugins: readonly {
          readonly package: string;
          readonly nativeCapabilityPolicies?: {
            readonly process?: { readonly executables: readonly unknown[] };
          };
        }[];
      };
    };
  };
  const requests = manifest.runtime.nativeCapabilities;
  const ceiling = distribution.profiles.desktop.plugins.find(
    (plugin) => plugin.package === '@topos/plugin-external-agent',
  )?.nativeCapabilityPolicies?.process?.executables;

  expect(ceiling).toEqual(
    requests.flatMap((request) =>
      request.executables.map((executable) => ({
        requestId: request.requestId,
        executableId: executable.id,
        source: executable.source,
        permissions: executable.permissions,
      })),
    ),
  );
});
