import type { SkinManifest } from '@/shared/theme/skin.js';

/** 平台外观引擎用例的结构化主题包；不复制插件的图片取色或 id 生成。 */
export function themePackFixture(
  hero: string,
  palette: Pick<SkinManifest, 'appearance' | 'colors'>,
  name = '测试主题',
): SkinManifest {
  return {
    schemaVersion: 1,
    id: `fixture-${hero.slice(-2)}`,
    name,
    origin: 'user',
    appearance: palette.appearance,
    hero,
    colors: palette.colors,
  };
}
