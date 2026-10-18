import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { pluginPackageDigest } from '@topos/plugin-runtime';

export interface SyntheticPluginCatalogEntry {
  readonly id: string;
  readonly key: string;
  readonly source: string;
  readonly assets?: Readonly<Record<string, string>> | undefined;
  readonly declares?: Readonly<Record<string, unknown>> | undefined;
  /** 清单协议版本；缺省 1.1。用到新声明键（例如 `deferred`）时要给够门槛。 */
  readonly protocol?: { readonly major: number; readonly minor: number } | undefined;
}

const EMPTY_DECLARATIONS = Object.freeze({
  tools: [],
  prompts: [],
  controls: [],
  surfaces: [],
  appActions: [],
  cliCommands: [],
  events: [],
  interceptors: [],
  backgroundServices: [],
  providedSlots: [],
  consumedSlots: [],
});

/** 写出真实 bundled catalog 与可 import 的 `toposPlugin` 包。 */
export async function stageSyntheticPluginCatalog(
  root: string,
  specifications: readonly SyntheticPluginCatalogEntry[],
): Promise<string> {
  const catalogRoot = path.join(root, 'catalog');
  const entries = [];
  for (const specification of specifications) {
    const packageRoot = path.join(catalogRoot, 'packages', specification.key);
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    await writeFile(path.join(packageRoot, 'dist', 'plugin.js'), specification.source);
    for (const [relative, body] of Object.entries(specification.assets ?? {})) {
      const target = path.join(packageRoot, relative);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, body);
    }
    const declares = { ...EMPTY_DECLARATIONS, ...specification.declares };
    const manifest = {
      id: specification.id,
      version: '1.0.0',
      protocol: specification.protocol ?? { major: 1, minor: 1 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: specification.key,
        title: specification.key,
        description: specification.key,
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares,
    };
    entries.push({
      manifest,
      packageRoot: `packages/${specification.key}`,
      digest: await pluginPackageDigest(packageRoot),
      pluginKey: `p_${Buffer.from(specification.id).toString('base64url')}`,
      policy: { trusted: true, removable: false, nativeCapabilities: [] },
      dependencyClosure: [],
    });
  }
  await writeFile(
    path.join(catalogRoot, 'plugin-catalog.json'),
    `${JSON.stringify({ version: 1, profile: 'fixture', entries })}\n`,
  );
  return catalogRoot;
}
