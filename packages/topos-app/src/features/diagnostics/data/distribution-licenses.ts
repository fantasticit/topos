import inter from '@/assets/meyli/fonts/Inter-OFL.txt?raw';
import noto from '@/assets/meyli/fonts/NotoSansSC-OFL.txt?raw';
import barlow from '@/assets/meyli/fonts/BarlowCondensed-OFL.txt?raw';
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
