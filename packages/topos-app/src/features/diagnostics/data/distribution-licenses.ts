const texts = import.meta.glob<string>('/src/assets/meyli/fonts/*-OFL.txt', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const inter = texts['/src/assets/meyli/fonts/Inter-OFL.txt']!;
const noto = texts['/src/assets/meyli/fonts/NotoSansSC-OFL.txt']!;
const barlow = texts['/src/assets/meyli/fonts/BarlowCondensed-OFL.txt']!;
import type { LicenseInfo } from '../model/system-types.js';
/** 文本随界面构建打包，来源是实际分发的字体与图形，不推断其他组件授权。 */
export const DISTRIBUTION_LICENSES: readonly LicenseInfo[] = [
  {
    key: 'provider-branding-notice',
    title: '供应商品牌图形来源声明',
    licenseId: 'Apache-2.0 / MIT',
    sourceLabel: '随包图形声明',
    text: providerNotice,
  },
  {
    key: 'provider-branding-apache',
    title: '供应商品牌图形参考源码',
    licenseId: 'Apache-2.0',
    sourceLabel: '随包图形许可',
    text: providerApache,
  },
  {
    key: 'provider-branding-mit',
    title: '供应商品牌图形路径',
    licenseId: 'MIT',
    sourceLabel: '随包图形许可',
    text: providerMit,
  },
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
import providerApache from '../../../../../../distribution/licenses/provider-branding/apache-2.0.txt?raw';
import providerMit from '../../../../../../distribution/licenses/provider-branding/mit.txt?raw';
import providerNotice from '../../../../../../distribution/licenses/provider-branding/notice.md?raw';
