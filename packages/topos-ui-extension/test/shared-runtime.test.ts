import { expect, it } from 'vitest';
import {
  installSharedUiRuntime,
  requireSharedUiModule,
  type SharedUiSpecifier,
} from '@/shared-runtime';

it('跨插件读取相同公共实现，释放后明确拒绝新消费者', () => {
  const target = {};
  const useState = () => 42;
  const dispose = installSharedUiRuntime(
    { react: { version: '19.2.8', exports: { useState } } },
    target,
  );
  expect(requireSharedUiModule('react', '19.2.8', ['useState'], 1, target).useState).toBe(useState);
  expect(requireSharedUiModule('react', '19.2.8', ['useState'], 1, target)).toBe(
    requireSharedUiModule('react', '19.2.8', ['useState'], 1, target),
  );
  dispose();
  expect(() => requireSharedUiModule('react', '19.2.8', ['useState'], 1, target)).toThrow();
});

it.each([
  ['react', '19.2.9', ['useState'], 1],
  ['react', '19.2.8', ['missingExport'], 1],
  ['react', '19.2.8', ['disabledExport'], 1],
  ['antd', '6.6.0', ['Button'], 1],
  ['react', '19.2.8', ['useState'], 2],
] as const)('不兼容请求 %s %s %j ABI %i 只拒绝该消费者', (specifier, version, names, abi) => {
  const target = {};
  const useState = () => 42;
  installSharedUiRuntime(
    { react: { version: '19.2.8', exports: { useState, disabledExport: undefined } } },
    target,
  );
  expect(() =>
    requireSharedUiModule(specifier as SharedUiSpecifier, version, names, abi, target),
  ).toThrow();
  expect(requireSharedUiModule('react', '19.2.8', ['useState'], 1, target).useState).toBe(useState);
});

it('旧释放句柄不能卸载后来安装的新一代共享依赖', () => {
  const target = {};
  const old = installSharedUiRuntime(
    { react: { version: '19.2.8', exports: { version: '19.2.8' } } },
    target,
  );
  old();
  installSharedUiRuntime({ react: { version: '20.0.0', exports: { version: '20.0.0' } } }, target);
  old();
  expect(requireSharedUiModule('react', '20.0.0', ['version'], 1, target).version).toBe('20.0.0');
});

it('宿主必须声明精确版本，失败安装不占据共享运行时', () => {
  const target = {};
  expect(() =>
    installSharedUiRuntime({ react: { version: '^19.2.0', exports: {} } }, target),
  ).toThrow();
  installSharedUiRuntime({ react: { version: '19.2.8', exports: { version: '19.2.8' } } }, target);
  expect(requireSharedUiModule('react', '19.2.8', ['version'], 1, target).version).toBe('19.2.8');
});

it('安装后调用方修改输入对象不能篡改已经发布的实现或版本', () => {
  const target = {};
  const useState = () => 42;
  const modules = { react: { version: '19.2.8', exports: { useState } } };
  installSharedUiRuntime(modules, target);
  modules.react.version = '20.0.0';
  modules.react.exports.useState = () => 7;
  const shared = requireSharedUiModule('react', '19.2.8', ['useState'], 1, target);
  expect(shared.useState).toBe(useState);
  expect(Object.isFrozen(shared)).toBe(true);
});

it('重复安装仅接受相同实现与版本，冲突不能替换正在被其他插件使用的依赖', () => {
  const target = {};
  const exports = { createElement: () => 42 };
  const modules = { react: { version: '19.2.8', exports } };
  const release = installSharedUiRuntime(modules, target);
  const duplicate = installSharedUiRuntime(modules, target);
  duplicate();
  expect(requireSharedUiModule('react', '19.2.8', ['createElement'], 1, target).createElement).toBe(
    exports.createElement,
  );
  expect(() => installSharedUiRuntime({ react: { version: '19.2.9', exports } }, target)).toThrow();
  release();
  expect(() => requireSharedUiModule('react', '19.2.8', ['createElement'], 1, target)).toThrow();
});
