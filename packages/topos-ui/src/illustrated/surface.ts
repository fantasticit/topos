import type { ColorScheme, Surface } from '../shared/theme/theme.js';
import palette from './palette.json';

/** 与生成的 CSS 共用唯一色表，避免组件库和自绘界面出现两套主题。 */
export function illustratedSurface(scheme: ColorScheme): Surface {
  const channels = palette[scheme];
  const css = (key: keyof typeof channels) => `hsl(${channels[key]})`;
  return {
    background: css('background'),
    card: css('card'),
    foreground: css('foreground'),
    muted: css('muted'),
    accent: css('accent'),
    brand: css('brand'),
    border: css('border'),
    subtle: css('subtle'),
    fill: css('muted'),
    fillHover: css('muted'),
  };
}
