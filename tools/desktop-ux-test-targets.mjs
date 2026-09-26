/** 桌面入口与弹窗的真实浏览器回归。 */
export const DESKTOP_UX_TEST_TARGETS = [
  [
    'packages/topos-app/src/features/conversation/model/desktop-pet-motion.ts',
    [
      'test/features/conversation/model/desktop-pet-motion.test.ts',
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/model/desktop-pet-state.ts',
    [
      'test/features/conversation/model/desktop-pet-state.test.ts',
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
    ],
  ],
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
    'packages/topos-app/src/features/preferences/model/desktop-pet-catalog.ts',
    [
      'test/features/conversation/model/desktop-pet-catalog.test.ts',
      'test/assets/pets/builtin-atlas.test.ts',
      'test/integration/pet-settings.test.tsx',
    ],
  ],
  ...['azure-muse', 'crimson-reverie', 'rose-maid', 'neon-rose', 'blush-lady', 'astral-weaver']
    .flatMap((id) => [
      `packages/topos-app/src/assets/pets/${id}.webp`,
      `packages/topos-app/src/assets/pets/hd/${id}.webp`,
      `packages/topos-app/src/assets/pets/aura/${id}-halo.webp`,
      `packages/topos-app/src/assets/pets/aura/${id}-particles.webp`,
    ])
    .map((file) => [file, ['test/assets/pets/builtin-atlas.test.ts']]),
  /* 补帧条带（S6/S8）：二十只内置宠物 row 0–8 各一条，尺寸契约由资产用例读取 WebP 头守住。 */
  [
    'packages/topos-app/src/features/preferences/model/desktop-pet-smooth-rows.ts',
    [
      'test/assets/pets/builtin-atlas.test.ts',
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
    ],
  ],
  ...[
    'mai-senpai',
    'obsidian-bunny',
    'cyber-succubus',
    'crimson-fox-agent',
    'nocturne-catgirl',
    'urban-witch',
    'azure-muse',
    'crimson-reverie',
    'rose-maid',
    'neon-rose',
    'blush-lady',
    'astral-weaver',
    'obsidian-secretary',
    'midnight-diva',
    'neon-agent',
    'crimson-hostess',
    'rain-detective',
    'starship-medic',
    'demon-manager',
    'lazy-landlady',
  ]
    .flatMap((id) =>
      [0, 1, 2, 3, 4, 5, 6, 7, 8].map(
        (row) => `packages/topos-app/src/assets/pets/smooth/${id}/row-${String(row)}.webp`,
      ),
    )
    .map((file) => [file, ['test/assets/pets/builtin-atlas.test.ts']]),
  ...[
    'packages/topos-app/src/features/conversation/ui/composer/pet-sprite-style.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-webgl-sampling.ts',
    'packages/topos-app/src/features/conversation/ui/composer/pet-webgl-renderer.ts',
    'packages/topos-app/src/features/conversation/ui/composer/PetWebglSprite.tsx',
    'packages/topos-app/src/features/conversation/ui/composer/InstalledPetVisual.tsx',
  ].map((file) => [
    file,
    [
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
      'test/features/conversation/ui/composer/desktop-pet-webgl.browser.test.ts',
    ],
  ]),
  [
    'packages/topos-app/src/shared/lib/desktop-pet-motion.ts',
    [
      'test/features/conversation/ui/composer/desktop-pet.test.tsx',
      'test/features/conversation/ui/composer/pet-webgl-renderer.test.ts',
      'test/platform/desktop/standalone-pet-window.test.ts',
    ],
  ],
  [
    'packages/topos-app/test/desktop-pet-webgl.fixture.tsx',
    ['test/features/conversation/ui/composer/desktop-pet-webgl.browser.test.ts'],
  ],
  ...[
    'obsidian-secretary',
    'midnight-diva',
    'neon-agent',
    'crimson-hostess',
    'rain-detective',
    'starship-medic',
    'demon-manager',
    'lazy-landlady',
  ]
    .flatMap((id) => [
      `packages/topos-app/src/assets/pets/${id}.webp`,
      `packages/topos-app/src/assets/pets/hd/${id}.webp`,
    ])
    .map((file) => [file, ['test/assets/pets/builtin-atlas.test.ts']]),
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
