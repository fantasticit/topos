import type {
  PetSurface,
  PetSurfaceLayer,
} from '@/features/conversation/ui/composer/pet-clip-player.js';

/** 帧在网格里的背景定位：与 WebGL 路径同一套行优先排布。 */
export function petFrameBackground(layer: Omit<PetSurfaceLayer, 'alpha'>) {
  const column = layer.frame % layer.columns;
  const row = Math.floor(layer.frame / layer.columns);
  const x = layer.columns > 1 ? (column / (layer.columns - 1)) * 100 : 0;
  const y = layer.rows > 1 ? (row / (layer.rows - 1)) * 100 : 0;
  return {
    backgroundImage: `url(${layer.url})`,
    backgroundSize: `${String(layer.columns * 100)}% ${String(layer.rows * 100)}%`,
    backgroundPosition: `${String(x)}% ${String(y)}%`,
  };
}

/**
 * 取不到 WebGL 时的降级画面：两层背景图，后一层是前台。背景图由浏览器按需加载，
 * 因此视为立即可用。
 */
export class PetDomSurface implements PetSurface {
  constructor(private readonly layers: readonly [HTMLElement, HTMLElement]) {}

  has(): boolean {
    return true;
  }

  load(): Promise<void> {
    return Promise.resolve();
  }

  draw(layers: readonly PetSurfaceLayer[]): void {
    const [back, front] = this.layers;
    const top = layers[layers.length - 1];
    const under = layers.length > 1 ? layers[0] : undefined;
    this.paint(front, top);
    this.paint(back, under);
  }

  dispose(): void {
    this.layers.forEach((element) => this.paint(element, undefined));
  }

  private paint(element: HTMLElement, layer: PetSurfaceLayer | undefined): void {
    if (layer === undefined) {
      element.style.opacity = '0';
      element.removeAttribute('data-pet-frame');
      return;
    }
    Object.assign(element.style, petFrameBackground(layer));
    element.style.opacity = String(layer.alpha);
    element.dataset.petFrame = String(layer.frame);
    element.dataset.petSource = layer.url;
  }
}
