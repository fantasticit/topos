// 通用控制端口由宿主合成夹具执行；公开模型类型迁移由入口消费者回归守住。
export const PLUGIN_CONTROL_TEST_TARGETS = [
  ...[
    'packages/topos-host/src/plugin-platform-context.ts',
    'packages/topos-host/src/plugin-model-status.ts',
  ].map((file) => [
    file,
    ['test/plugin-platform-native-access.test.ts', 'test/plugin-model-status.test.ts'],
  ]),
  ...[
    'packages/topos-plugin-node-api/src/index.ts',
    'packages/topos-plugin-node-api/src/model-binding-access.ts',
  ].map((file) => [file, ['test/model-binding-access.test.ts']]),
];
