const BROWSER_TEST = 'test/integration/brand-theme-visibility.browser.test.ts';
const PRODUCT_TESTS = [
  'test/integration/app.behavior.test.tsx',
  'test/features/conversation/ui/composer/recipient-options.test.tsx',
  BROWSER_TEST,
];
const SIDEBAR_TESTS = ['test/app/shell/sidebar-collapsed-brand.test.tsx', BROWSER_TEST];

/** 暗色品牌资产与两处产品头像的精确回归图。 */
export const APP_BRAND_TARGETS = [
  [
    'packages/topos-app/src/assets/xiaoda-lockup-dark.png',
    ['test/integration/brand-lockup.test.tsx', BROWSER_TEST],
  ],
  ['packages/topos-app/src/shared/ui/brand-lockup.module.css', [BROWSER_TEST]],
  ['packages/topos-app/src/assets/xiaoda-mark-dark.png', SIDEBAR_TESTS],
  ['packages/topos-app/src/shared/ui/sidebar.module.css', [BROWSER_TEST]],
  ['packages/topos-app/src/app/shell/SidebarToggleFace.tsx', SIDEBAR_TESTS],
  ['packages/topos-app/src/assets/xiaoda-product-avatar-dark.png', PRODUCT_TESTS],
  ...['ProductAvatar.tsx', 'product-avatar.module.css'].map((file) => [
    `packages/topos-app/src/shared/ui/${file}`,
    PRODUCT_TESTS,
  ]),
  ...['brand-theme-visibility-preview.tsx', 'brand-theme-visibility-preview.html'].map((file) => [
    `packages/topos-app/test/${file}`,
    [BROWSER_TEST],
  ]),
];
