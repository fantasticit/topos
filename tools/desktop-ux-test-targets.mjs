/** 桌面入口与弹窗的真实浏览器回归。 */
export const DESKTOP_UX_TEST_TARGETS = [
  /* 桌宠编排：片段播放器与编排器各有纯逻辑用例，组件用例把它们装配起来走一遍。 */
  ...[
    'packages/topos-app/src/features/conversation/ui/composer/pet-clip-timeline.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-clip-player.ts',
  ].map((file) => [
    file,
    [
      'test/features/conversation/ui/composer/pet-clip-player.test.ts',
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
    ],
  ]),
  ...[
    'packages/topos-app/src/features/conversation/ui/composer/pet-director.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-director-ports.ts',
  ].map((file) => [
    file,
    [
      'test/features/conversation/ui/composer/pet-director.test.ts',
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
    ],
  ]),
  [
    'packages/topos-app/src/features/conversation/ui/composer/pet-stage.ts',
    [
      'test/features/conversation/ui/composer/pet-stage.test.ts',
      'test/features/conversation/ui/composer/standalone-desktop-pet.test.tsx',
    ],
  ],
  /* 视频桌宠（协议 v3）：播放器、编排器与装配钩子；真实内核里的编码选择与透明只有浏览器用例看得见。 */
  ...[
    'packages/topos-app/src/features/conversation/ui/composer/pet-video-player.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-video-director.ts',
    'packages/topos-app/src/features/conversation/ui/composer/use-pet-video-director.ts',
  ].map((file) => [
    file,
    [
      'test/features/conversation/ui/composer/pet-video-player.test.ts',
      'test/features/conversation/ui/composer/pet-video-director.test.ts',
      'test/features/conversation/ui/composer/desktop-pet-video.browser.test.ts',
    ],
  ]),
  ...[
    'packages/topos-app/test/desktop-pet-video.html',
    'packages/topos-app/test/desktop-pet-video.fixture.tsx',
  ].map((file) => [
    file,
    ['test/features/conversation/ui/composer/desktop-pet-video.browser.test.ts'],
  ]),
  ...[
    'packages/topos-app/src/features/conversation/ui/composer/PetShell.tsx',
    'packages/topos-app/src/features/conversation/ui/composer/pet-effects.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-gestures.ts',
  ].map((file) => [
    file,
    [
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
      'test/features/conversation/ui/composer/pet-director.test.ts',
      'test/features/conversation/ui/composer/pet-video-director.test.ts',
    ],
  ]),
  ...[
    'packages/topos-app/src/features/conversation/ui/composer/use-pet-director.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-dom-surface.ts',
  ].map((file) => [file, ['test/features/conversation/ui/composer/desktop-pet.test.tsx']]),
  [
    'packages/topos-app/src/shared/ui/use-prefers-reduced-motion.ts',
    ['test/features/conversation/ui/composer/desktop-pet.test.tsx'],
  ],
  /*
   * 桌宠组件用例既逐项驱动动画与缩放行为，也直接读取 CSS 守住独立窗口的光效安全区。
   * 两个文件必须共用这份精确范围，否则纯样式边界回归会被误判为只能跑界面整包。
   */
  [
    'packages/topos-app/src/features/conversation/ui/composer/DesktopPet.tsx',
    ['test/features/conversation/ui/composer/desktop-pet.test.tsx'],
  ],
  /* 主题光效是否真的可见、是否在本体之后、是否在播放，只有真实浏览器的计算样式说得清。 */
  [
    'packages/topos-app/src/features/conversation/ui/composer/desktop-pet.module.css',
    [
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
      'test/integration/pet-theme-aura.browser.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/composer/PetThemeAura.tsx',
    [
      'test/features/conversation/ui/composer/pet-theme-aura.test.tsx',
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
      'test/integration/pet-theme-aura.browser.test.ts',
    ],
  ],
  ...[
    'packages/topos-app/test/pet-theme-aura-preview.html',
    'packages/topos-app/test/pet-theme-aura-preview.tsx',
  ].map((file) => [file, ['test/integration/pet-theme-aura.browser.test.ts']]),
  [
    'packages/topos-app/src/features/conversation/ui/composer/StandaloneDesktopPet.tsx',
    ['test/features/conversation/ui/composer/standalone-desktop-pet.test.tsx'],
  ],
  [
    'packages/topos-app/src/platform/desktop/standalone-pet-window.ts',
    [
      'test/platform/desktop/standalone-pet-window.test.ts',
      'test/features/conversation/ui/composer/standalone-desktop-pet.test.tsx',
    ],
  ],
  /*
   * 内置宠物目录决定设置页列表、输入框旁桌宠与独立窗口解析到的宠物；图集资产的尺寸契约
   * （常规图集 8×11，高清图集为同一网格的整数倍密度）由资产用例逐字节读取 WebP 头守住。
   */
  [
    'packages/topos-app/src/features/preferences/model/index.ts',
    [
      'test/features/conversation/model/desktop-pet-catalog.test.ts',
      'test/assets/pets/builtin-atlas.test.ts',
      'test/integration/pet-settings.test.tsx',
    ],
  ],
  ...[
    'packages/topos-app/src/features/conversation/ui/composer/pet-sprite-style.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-webgl-sampling.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-webgl-surface.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-webgl-shaders.ts',
  ].map((file) => [
    file,
    [
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
      'test/features/conversation/ui/composer/desktop-pet-webgl.browser.test.ts',
    ],
  ]),
  [
    'packages/topos-app/test/desktop-pet-webgl.fixture.tsx',
    ['test/features/conversation/ui/composer/desktop-pet-webgl.browser.test.ts'],
  ],
  [
    'packages/topos-app/src/shared/theme/native-chrome.css',
    [
      'test/integration/native-chrome-css.test.ts',
      'test/integration/scrollbar-consistency.browser.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/preferences/ui/use-lazy-skin-preview.ts',
    [
      'test/features/preferences/ui/theme-preview-visibility.test.tsx',
      'test/features/preferences/ui/theme-preview-visibility.browser.test.ts',
    ],
  ],
  ...[
    'packages/topos-app/test/theme-preview-visibility.html',
    'packages/topos-app/test/theme-preview-visibility.fixture.tsx',
  ].map((file) => [
    file,
    ['test/features/preferences/ui/theme-preview-visibility.browser.test.ts'],
  ]),
  ['packages/topos-host/src/session-empty.ts', ['test/session-empty.test.ts']],
  [
    'packages/topos-app/src/app/composition/new-task.ts',
    [
      'test/app/composition/workspace-commands.test.ts',
      'test/app/composition/new-task-wire.test.tsx',
    ],
  ],
  ...['tsx', 'html'].map((extension) => [
    `packages/topos-app/test/desktop-ux-preview.${extension}`,
    ['test/integration/desktop-ux.browser.test.ts'],
  ]),
  [
    'packages/topos-app/src/features/connectors/ui/mcp-connector-setup.module.css',
    [
      'test/integration/desktop-ux.browser.test.ts',
      'test/integration/feishu-connector-setup.test.tsx',
    ],
  ],
];
