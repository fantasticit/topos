import { NATIVE_SKIN, skinColorsForScheme, surfaceFromSkin, type SkinManifest } from './skin.js';
import { surfaceOf, type ColorScheme, type Surface } from './theme.js';

/** 宿主与独立插件根共用同一份当前模式材质，避免主题服务另行推导。 */
export function surfaceForAppearance(skin: SkinManifest, scheme: ColorScheme): Surface {
  return skin.origin === 'native' && skin.id === NATIVE_SKIN.id
    ? surfaceOf(scheme)
    : surfaceFromSkin(skinColorsForScheme(skin, scheme), scheme);
}
