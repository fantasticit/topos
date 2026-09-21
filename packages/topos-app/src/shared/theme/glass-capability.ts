export type GlassMode = 'opaque' | 'blurred' | 'refracted' | 'native';

export interface GlassCapabilities {
  readonly reducedTransparency: boolean;
  readonly nativeGlass: boolean;
  readonly svgBackdropFilter: boolean;
}

export interface TransparencyQuery {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

interface GlassModeInstallation {
  readonly root: HTMLElement;
  readonly query: TransparencyQuery;
  readonly nativeGlass: boolean;
  readonly svgBackdropFilter: boolean;
  readonly onModeChange?: (mode: GlassMode) => void;
}

/** 按无障碍偏好与平台能力选择材质实现；结果不改变任何业务交互。 */
export function resolveGlassMode(capabilities: GlassCapabilities): GlassMode {
  if (capabilities.reducedTransparency) {
    return 'opaque';
  }
  if (capabilities.nativeGlass) {
    return 'native';
  }
  if (capabilities.svgBackdropFilter) {
    return 'refracted';
  }
  return 'blurred';
}

/** 只在根节点落一次材质模式，所有表面由 CSS 与平台适配层共同消费。 */
export function applyGlassMode(root: HTMLElement, capabilities: GlassCapabilities): GlassMode {
  const mode = resolveGlassMode(capabilities);
  root.dataset.glassMode = mode;
  return mode;
}

/** 跟随系统透明度偏好维护根节点状态；停止时释放唯一一条媒体查询监听。 */
export function installGlassMode(installation: GlassModeInstallation): () => void {
  const sync = (): void => {
    const mode = applyGlassMode(installation.root, {
      reducedTransparency: installation.query.matches,
      nativeGlass: installation.nativeGlass,
      svgBackdropFilter: installation.svgBackdropFilter,
    });
    installation.onModeChange?.(mode);
  };
  sync();
  installation.query.addEventListener('change', sync);
  return () => {
    installation.query.removeEventListener('change', sync);
  };
}
