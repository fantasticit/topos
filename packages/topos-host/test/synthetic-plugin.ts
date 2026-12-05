import path from 'node:path';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

interface SyntheticPluginOptions {
  readonly id: string;
  readonly key: string;
  readonly title?: string;
  readonly description?: string;
  readonly defaultEnabled?: boolean;
  readonly requires?: readonly string[];
  readonly dependencies?: ToposPluginManifest['capability']['dependencies'];
  readonly modelSlots?: readonly unknown[];
  readonly activation?: 'immediate' | 'next-run';
  readonly activationDescription?: string;
  readonly controls?: readonly string[];
  readonly peerOnlyControls?: readonly string[];
  readonly readiness?: string;
  readonly topics?: readonly string[];
  readonly lifecycles?: readonly { readonly id: string }[];
  readonly backgroundServices?: readonly { readonly id: string }[];
  readonly environmentKey?: string;
  readonly pinnedReason?: string;
  /** 清单协议；缺省 1.0。用到新声明键（例如 `deferred`）时给够门槛。 */
  readonly protocol?: string;
  readonly tools?: readonly { readonly id: string }[];
  readonly deferred?: readonly Readonly<Record<string, unknown>>[];
  /** 其余声明键原样并进 `declares`（上面没有单列的那些）。 */
  readonly declares?: Readonly<Record<string, unknown>>;
}

/** 构造不携带任何官方插件语义的平台测试清单。 */
export function syntheticPluginManifest(options: SyntheticPluginOptions): ToposPluginManifest {
  return parseToposPluginManifest(
    JSON.stringify({
      name: options.id,
      version: '0.0.1',
      toposPlugin: {
        protocol: options.protocol ?? '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: options.key,
          title: options.title ?? options.key,
          description: options.description ?? `${options.key} fixture`,
          defaultEnabled: options.defaultEnabled ?? true,
          dependencies: options.dependencies ?? [],
          requires: options.requires ?? [],
          modelSlots: options.modelSlots ?? [],
          ...(options.environmentKey === undefined
            ? {}
            : { environmentKey: options.environmentKey }),
          ...(options.pinnedReason === undefined ? {} : { pinnedReason: options.pinnedReason }),
          ...(options.activation === undefined ? {} : { activation: options.activation }),
          ...(options.activationDescription === undefined
            ? {}
            : { activationDescription: options.activationDescription }),
        },
        declares: {
          tools: options.tools ?? [],
          ...(options.deferred === undefined ? {} : { deferred: options.deferred }),
          prompts: [],
          controls: options.controls ?? [],
          ...(options.peerOnlyControls === undefined
            ? {}
            : { peerOnlyControls: options.peerOnlyControls }),
          ...(options.readiness === undefined ? {} : { readiness: { status: options.readiness } }),
          topics: options.topics ?? [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: options.backgroundServices ?? [],
          providedSlots: [],
          consumedSlots: [],
          lifecycles: options.lifecycles ?? [],
          ...options.declares,
        },
      },
    }),
  );
}

/** 把合成清单放进宿主通用 catalog，不读取任何业务插件目录。 */
export function syntheticPluginCatalog(
  manifests: readonly ToposPluginManifest[],
): readonly PluginRuntimeCatalogEntry[] {
  return manifests.map((manifest) => ({
    manifest,
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: path.join(process.cwd(), '.synthetic-plugins', manifest.id),
    digest: `fixture:${manifest.id}`,
    state: 'active',
  }));
}
