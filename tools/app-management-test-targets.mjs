/** 管理页的精确回归登记；保留每项判定与变异证据。 */
export const APP_MANAGEMENT_TARGETS = [
  ['tools/app-management-test-targets.mjs', ['affected-tests.test.ts']],
  [
    'packages/topos-app/src/app/composition/PluginCatalogPane.tsx',
    [
      'test/app/composition/plugin-catalog-pane.test.tsx',
      'test/app/composition/plugins-pane-rejections.test.tsx',
      'test/integration/capability-wire.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/mention-sources/model/mention-sources.ts',
    [
      'test/features/mention-sources/mention-sources.test.tsx',
      'test/integration/composer-mention-sources.test.tsx',
    ],
  ],
  ...['ui/CapabilityPane.tsx', 'model/command-rejection.ts'].map((file) => [
    `packages/topos-app/src/features/capabilities/${file}`,
    [
      'test/features/capabilities/ui/capability-pane.test.tsx',
      'test/features/capabilities/model/command-rejection.test.ts',
      'test/app/composition/plugins-pane-rejections.test.tsx',
      'test/integration/capability-wire.test.tsx',
    ],
  ]),
  [
    'packages/topos-app/src/features/capabilities/data/plugin-catalog.ts',
    [
      'test/features/capabilities/data/plugin-catalog.test.ts',
      'test/features/capabilities/data/plugin-catalog-brand-icons.test.ts',
      'test/features/capabilities/data/plugin-catalog-inspector.test.ts',
      'test/features/capabilities/data/plugin-catalog-mention-sources.test.ts',
      'test/features/capabilities/data/plugin-catalog-nav.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/capabilities/ui/ModelSlot.tsx',
    ['test/features/capabilities/ui/plugin-model-section.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/capabilities/ui/PluginModelSection.tsx',
    ['test/features/capabilities/ui/plugin-model-section.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/models/ui/model-pick-step.tsx',
    [
      'test/features/models/ui/model-pick-step.test.tsx',
      'test/integration/model-add-flow.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/models/ui/provider-pane.tsx',
    ['test/integration/model-channels.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/models/ui/use-local-providers.ts',
    ['test/integration/model-add-flow.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/models/ui/model-add-dialog.tsx',
    ['test/integration/model-add-flow.test.tsx'],
  ],
  [
    'packages/topos-app/src/app/composition/McpSetupRequests.tsx',
    ['test/integration/mcp-setup-answer.test.tsx', 'test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/requests/RequestConfigurationProvider.tsx',
    [
      'test/integration/mcp-setup-answer.test.tsx',
      'test/features/conversation/ui/requests/composer-answer.test.tsx',
      'test/package/module-boundaries.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/mcp/ui/McpSetupAnswer.tsx',
    ['test/integration/mcp-setup-answer.test.tsx', 'test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-app/src/features/mcp/ui/mcp-setup-answer.module.css',
    ['test/integration/mcp-setup-answer.test.tsx', 'test/shared/theme/tone-tokens-defined.test.ts'],
  ],
  /*
   * 定时任务那一屏。**此前一条都没登记**，于是改这几个文件时本地钩子挑不出用例，
   * 只能整包回归——门禁因此在推送时才拦下来，而不是在改动当时。
   */
  [
    'packages/topos-app/src/features/automation/model/automation-view.ts',
    [
      'test/features/automation/model/automation-view.test.ts',
      'test/features/automation/ui/automation-pane.test.tsx',
      'test/features/automation/ui/automation-missed-runs.test.tsx',
      'test/integration/automation-card-identity.test.tsx',
      'test/integration/automation-stale-load.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/automation/data/automation-commands.ts',
    [
      'test/features/automation/data/automation-edit.test.ts',
      'test/integration/automation-edit-wire.test.tsx',
      'test/features/automation/ui/automation-missed-runs.test.tsx',
      'test/integration/automation-card-identity.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/automation/ui/AutomationPane.tsx',
    [
      'test/features/automation/ui/automation-pane.test.tsx',
      'test/features/automation/ui/automation-missed-runs.test.tsx',
      'test/integration/automation-card-identity.test.tsx',
    ],
  ],
  /*
   * 从 `AutomationPane` 拆出来的那一块。**真正挑得出它的只有 `card-identity` 那一份**
   * ——变异检验实测：把这个组件整个改成 `return null`，`automation-pane` 与
   * `automation-missed-runs` 两份**照样全绿**，只有 `card-identity` 红了两条。
   * 登记一组挑不出问题的用例，等于让这道门禁在这个文件上形同虚设。
   */
  [
    'packages/topos-app/src/features/automation/ui/AutomationFacts.tsx',
    [
      'test/integration/automation-card-identity.test.tsx',
      'test/features/automation/ui/automation-pane.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/automation/ui/AutomationEditor.tsx',
    [
      'test/integration/automation-editor.test.tsx',
      'test/integration/automation-editor-assets.test.tsx',
      'test/integration/automation-menu-shape.test.tsx',
      'test/features/automation/ui/automation-missed-runs.test.tsx',
    ],
  ],
  /* 从 `AutomationEditor` 拆出来的那一块（`max-lines` 顶到了），同理。 */
  [
    'packages/topos-app/src/features/automation/ui/AutomationLifecycleNotice.tsx',
    [
      'test/features/automation/ui/automation-missed-runs.test.tsx',
      'test/integration/automation-editor.test.tsx',
    ],
  ],
  /*
   * 编辑页的纯逻辑那一半（草稿形状、逐条校验、草稿 ↔ 载荷）。
   *
   * 变异检验实测（把 `intOf` 改成 `+ 1`，全包 305 份跑完）：`automation-draft` 红 8 条、
   * `automation-editor` 红 4 条、`automation-edit-wire` 红 3 条，**其余 302 份全绿**。
   * `automation-time-merge` 那一份对这个变异不红（它咬的是"落点来自插件包那个函数"，
   * 与时分怎么解析无关），但它守的正是这个文件的 import 那一行——那一行改回自己算，
   * 只有它会红，所以一并登记。
   */
  [
    'packages/topos-app/src/features/automation/model/automation-draft.ts',
    [
      'test/features/automation/model/automation-draft.test.ts',
      'test/integration/automation-time-merge.test.ts',
      'test/integration/automation-editor.test.tsx',
      'test/integration/automation-edit-wire.test.tsx',
    ],
  ],
  /*
   * 编辑页的时间原语（日期控件那两个方向、绝对时刻 → 本地字段、间隔周期与相位锚点）。
   *
   * 变异检验实测，两轮：把 `localFieldsOf` 的取值 `+ 1` → 只有 `automation-draft` 红 2 条；
   * 再把日期控件那一头、相位锚点、时区清单三处一起改坏 → `automation-date-input` 红 5、
   * `automation-draft` 红 2、`automation-editor` 红 2、`automation-edit-wire` 红 1。
   * 登记的是这四份的并集：**单挑任何一份都盖不住这个文件**。
   */
  [
    'packages/topos-app/src/features/automation/model/automation-time.ts',
    [
      'test/features/automation/model/automation-draft.test.ts',
      'test/features/automation/ui/automation-date-input.test.tsx',
      'test/integration/automation-editor.test.tsx',
      'test/integration/automation-edit-wire.test.tsx',
    ],
  ],
  /*
   * 这一屏与宿主之间那条线，外加能力块开关的判定。
   *
   * 变异检验实测，两轮：把能力开关判定改成恒"开着" → `automation-capability` 红 2 条
   * （其中一条是从 `App` 打起的那一条，它守的是骨架把那张表递进来了）；把"只在这条
   * 路由上取数"改成恒真、再把"已保存"那一格改成恒假 → `automation-edit-wire` 红 3、
   * `automation-stale-load` 红 1、`automation-wire` 红 1。
   */
  [
    'packages/topos-app/src/features/automation/application/use-automation.ts',
    [
      'test/integration/automation-capability.test.tsx',
      'test/integration/automation-wire.test.tsx',
      'test/integration/automation-stale-load.test.ts',
      'test/integration/automation-edit-wire.test.tsx',
    ],
  ],
  /*
   * 用例读别人 `src` 的那张别名表。**它不是配置的小事**：指错了 vite 会静默回落到
   * `node_modules` 里的 `dist`，于是整个测试面建立在一份过期构建上（`topos-host`
   * 那一侧记着现场：在 core 的 `src` 里改坏一处判定，消费方三百多条用例全绿）。
   *
   * 变异检验实测：把 `@topos/plugin-automation` 那一格指到一个不存在的文件，
   * 16 份用例当场收集失败，而**唯一给出一条有意义断言的是
   * `automation-plugin-entry`**（它判别名指向的文件真的在）。core 那几格由
   * `core-from-src` 同形态守着，一并登记。
   */
  [
    'packages/topos-app/vitest.alias.ts',
    ['test/integration/automation-plugin-entry.test.ts', 'test/package/core-from-src.test.ts'],
  ],
  [
    'packages/topos-app/src/features/automation/ui/automation-pane.module.css',
    ['test/features/automation/ui/automation-pane.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/automation/ui/automation-editor.module.css',
    ['test/integration/automation-editor.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/mcp/ui/mcp-center.module.css',
    ['test/features/mcp/ui/mcp-settings.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/mcp/data/mcp-commands.ts',
    ['test/features/mcp/data/mcp-commands.test.ts'],
  ],
  [
    'packages/topos-app/src/features/mcp/model/mcp-editor-validation.ts',
    ['test/features/mcp/model/mcp-editor-validation.test.ts'],
  ],
  [
    'packages/topos-app/src/features/mcp/ui/mcp-secret-editor.tsx',
    ['test/features/mcp/model/mcp-secret-editor.test.ts'],
  ],
  [
    'packages/topos-app/src/features/mcp/ui/McpCenter.tsx',
    ['test/features/mcp/ui/mcp-center.test.ts', 'test/features/mcp/ui/mcp-settings.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/mcp/ui/McpEditor.tsx',
    ['test/features/mcp/ui/mcp-settings.test.tsx', 'test/integration/mcp-setup-answer.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/mcp/ui/McpImporter.tsx',
    ['test/features/mcp/ui/mcp-settings.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/mcp/ui/McpServerCard.tsx',
    ['test/features/mcp/ui/mcp-settings.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/mcp/ui/McpServerDetail.tsx',
    ['test/features/mcp/ui/mcp-settings.test.tsx'],
  ],
  [
    'packages/topos-app/src/app/composition/settings-panel.ts',
    [
      'test/integration/mcp-plugin-placement.test.tsx',
      'test/integration/settings-frame.test.tsx',
      'test/integration/app.behavior.test.tsx',
    ],
  ],
  ['packages/topos-app/src/features/mcp/data/mcp-port.ts', ['test/integration/use-mcp.test.tsx']],
  [
    'packages/topos-app/src/shared/ui/RemoveControl.tsx',
    ['test/integration/asset-remove.test.tsx', 'test/integration/summon-catalog-pane.test.tsx'],
  ],
  [
    'packages/topos-app/src/shared/ui/remove-control.module.css',
    ['test/integration/asset-remove.test.tsx', 'test/integration/summon-catalog-pane.test.tsx'],
  ],
];
