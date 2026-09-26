/** 偏好设置界面的精确回归登记。 */
export const PREFERENCES_TEST_TARGETS = [
  [
    'packages/topos-app/src/features/preferences/ui/AppShortcutSettings.tsx',
    [
      'test/features/preferences/ui/app-shortcut-settings.test.tsx',
      'test/integration/composer-shortcut-settings.test.tsx',
      'test/integration/settings-frame.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/preferences/ui/ShortcutRecorder.tsx',
    [
      'test/features/preferences/ui/app-shortcut-settings.test.tsx',
      'test/integration/composer-shortcut-settings.test.tsx',
      'test/integration/settings-frame.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/preferences/ui/PetCenter.tsx',
    ['test/integration/pet-settings.test.tsx', 'test/integration/desktop-settings-wire.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/preferences/ui/pet-center.module.css',
    ['test/integration/pet-settings.test.tsx'],
  ],
];
