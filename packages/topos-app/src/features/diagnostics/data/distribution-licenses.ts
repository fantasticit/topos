const texts = import.meta.glob<string>('/src/assets/meyli/fonts/*-OFL.txt', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const inter = texts['/src/assets/meyli/fonts/Inter-OFL.txt']!;
const noto = texts['/src/assets/meyli/fonts/NotoSansSC-OFL.txt']!;
const barlow = texts['/src/assets/meyli/fonts/BarlowCondensed-OFL.txt']!;
import type { LicenseInfo } from '../model/system-types.js';
/** 文本随界面构建打包，来源是基础界面实际分发的字体，不推断其他组件授权。 */
export const DISTRIBUTION_LICENSES: readonly LicenseInfo[] = [
  {
    key: 'font-inter',
    title: 'Inter',
    licenseId: 'OFL-1.1',
    sourceLabel: '随包字体许可',
    text: inter,
  },
  {
    key: 'font-noto',
    title: 'Noto Sans SC',
    licenseId: 'OFL-1.1',
    sourceLabel: '随包字体许可',
    text: noto,
  },
  {
    key: 'font-barlow',
    title: 'Barlow Condensed',
    licenseId: 'OFL-1.1',
    sourceLabel: '随包字体许可',
    text: barlow,
  },
];
