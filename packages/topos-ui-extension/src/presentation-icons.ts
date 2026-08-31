import type {
  PluginPresentationManifest,
  PresentationIcon,
  PresentationRegistryOptions,
} from './presentation-types.js';
import { validPresentationIconPath } from './presentation-icon-path.js';

function plainPaths(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 32) {
    return false;
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(value).length !== value.length + 1) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!validPresentationIconPath(descriptors[String(index)]?.value)) {
      return false;
    }
  }
  return true;
}

function iconOf(value: unknown): PresentationIcon {
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new Error('图标必须使用普通的几何数据对象。');
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const paths = descriptors.paths?.value as unknown;
  if (Reflect.ownKeys(value).length !== 1 || !plainPaths(paths) || paths.join('').length > 16_384) {
    throw new Error('图标路径无效或超出限制；请使用有界的 SVG path 几何数据。');
  }
  return Object.freeze({ paths: Object.freeze([...paths] as string[]) });
}

export function iconEntries(
  owner: string,
  entries: Readonly<Record<string, PresentationIcon>>,
): Readonly<Record<string, PresentationIcon>> {
  const keys = Object.keys(entries);
  if (keys.length > 64) {
    throw new Error('每批呈现清单最多注册 64 个图标。');
  }
  return Object.fromEntries(
    keys.map((key) => {
      if (
        !key.startsWith(`${owner}:`) ||
        !/^[a-z][a-z0-9._-]{0,127}$/.test(key.slice(owner.length + 1))
      ) {
        throw new Error(`图标键必须归 owner ${owner} 所有：${key}`);
      }
      return [key, iconOf(entries[key])];
    }),
  );
}

export function validateIconReferences(
  owner: string,
  manifest: PluginPresentationManifest,
  available: (key: string) => boolean,
  options: PresentationRegistryOptions,
): readonly string[] {
  const presentations = [
    ...Object.values(manifest.tools ?? {}),
    ...Object.values(manifest.assignees ?? {}),
    ...Object.values(manifest.processKinds ?? {}),
    ...(manifest.toolPatterns ?? []),
  ];
  const warnings = new Set<string>();
  for (const presentation of presentations) {
    const key = presentation.icon;
    if (key === undefined) {
      continue;
    }
    if (typeof key !== 'string') {
      throw new Error('呈现图标必须是宿主 token 或插件图标键。');
    }
    if (key.includes(':')) {
      if (!key.startsWith(`${owner}:`) || !available(key)) {
        throw new Error(`图标引用必须指向当前 owner 已声明的图标：${key}`);
      }
    } else if (options.hostIconKeys !== undefined && !options.hostIconKeys.includes(key)) {
      warnings.add(key);
    }
  }
  return [...warnings];
}

export function reportIconWarnings(
  owner: string,
  warnings: readonly string[],
  options: PresentationRegistryOptions,
): void {
  for (const key of warnings) {
    try {
      options.onIconWarning?.(owner, key);
    } catch {
      // 反馈出口不能阻断注册事务或令调用方丢失释放句柄。
    }
  }
}
