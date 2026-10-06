import { describe, expect, it } from 'vitest';

import {
  discoverDesktopPetConsumer,
  scanDesktopPetConsumer,
  scanDesktopPetPlatformSource,
  scanDesktopPetStandaloneCss,
  type DesktopPetConsumerPolicy,
} from './support/desktop-pet-ownership-scanner.js';

const PHASE_POLICY: DesktopPetConsumerPolicy = {
  ownerImports: ['petPhaseOf'],
  ownerCalls: ['petPhaseOf'],
  ownsPhase: true,
  ownsScale: false,
};
const SCALE_POLICY: DesktopPetConsumerPolicy = {
  ownerImports: ['isDesktopPetScale'],
  ownerCalls: ['isDesktopPetScale'],
  ownsScale: true,
  ownsPhase: false,
};

function consumer(body: string, api: string): string {
  return `import { ${api} } from '@topos/plugin-desktop-pet/browser';\n${api}(value);\n${body}`;
}

describe('桌面宠物所有权纯扫描器', () => {
  it.each([
    ['switch/case', `switch (value) { case 'running': break; default: break; }`],
    ['数组 includes', `['idle', 'queued'].includes(value);`],
    ['Set has', `new Set(['needs-input', 'error']).has(value);`],
    ['条件表达式', `const state = value === 'running' ? 'working' : 'idle';`],
    ['idle 单独判断', `if (value === 'idle') consume();`],
  ])('拒绝用%s复制 owner phase 判据', (_label, body) => {
    expect(
      scanDesktopPetConsumer(consumer(body, 'petPhaseOf'), 'PetShell.tsx', PHASE_POLICY),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据')]));
  });

  it.each([
    ['数组', `const range = [0.7, 4]; range.includes(value);`],
    ['等价算式', `const range = [7 / 10, 2 + 2]; range.includes(value);`],
    ['Set', `new Set([70 / 100, 8 / 2]).has(value);`],
    ['宽度算式', `const base = 12 * 16; base * value;`],
  ])('拒绝用%s复制 owner scale 判据', (_label, body) => {
    expect(
      scanDesktopPetConsumer(
        consumer(body, 'isDesktopPetScale'),
        'appearance-sync.ts',
        SCALE_POLICY,
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物尺寸判据')]));
  });

  it.each(['width: 12rem;', 'width: calc(10rem + 2rem);', 'max-width: var(--pet-size);'])(
    '拒绝 standalone selector 声明 %s',
    (declaration) => {
      expect(
        scanDesktopPetStandaloneCss(`.pet[data-pet-standalone='true'] { ${declaration} }`),
      ).toEqual([expect.stringContaining('standalone selector')]);
    },
  );

  it.each([
    `.pet[data-pet-standalone = 'true'] { width: 12rem; }`,
    `.pet[data-pet-standalone] { width: calc(10rem + 2rem); }`,
    `.pet[data-pet-standalone^='yes'] { inline-size: 12rem; }`,
    `.pet[data-pet-standalone$='yes'] { min-inline-size: 12rem; }`,
    `.pet[data-pet-standalone~='yes'] { max-inline-size: 12rem; }`,
    `.pet[data-pet-standalone|='yes'] { inline-size: 12rem; }`,
    `.pet[data-pet-standalone*='yes'] { inline-size: 12rem; }`,
  ])('拒绝带空白的等值 selector 与 presence selector：%s', (css) => {
    expect(scanDesktopPetStandaloneCss(css)).toEqual([
      expect.stringContaining('standalone selector'),
    ]);
  });

  it('不把通用 standalone selector 当成桌面宠物样式', () => {
    expect(scanDesktopPetStandaloneCss(`[data-standalone] { width: 12rem; }`)).toEqual([]);
  });

  it('不把无关重试次数 4 当成宠物尺寸', () => {
    expect(
      scanDesktopPetPlatformSource(
        `const retryLimit = 4;`,
        'packages/topos-host/src/pet-transport.ts',
      ),
    ).toEqual([]);
  });

  it('平台对象属性表达的宠物尺寸判据仍会被发现', () => {
    expect(
      scanDesktopPetPlatformSource(
        `const appearance = { petScale: 4 };`,
        'packages/topos-host/src/transport.ts',
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining('宠物尺寸判据 4')]));
  });

  it.each([
    [
      'Core 新文件',
      `const desktopPetScaleRange = [7 / 10, 2 + 2];`,
      'packages/topos-core/src/desktop-pet.ts',
    ],
    [
      'Host 新文件',
      `const desktopPetPhaseMap = { idle: 'rest', running: 'work' };`,
      'packages/topos-host/src/pet-state.ts',
    ],
  ])('发现%s复制 owner 决策', (_label, source, fileName) => {
    expect(scanDesktopPetPlatformSource(source, fileName)).not.toEqual([]);
  });

  it('发现 App 新文件的敏感 owner API 与桌宠语义', () => {
    const source = `
      import { clampDesktopPetScale } from '@topos/plugin-desktop-pet/browser';
      export const petScale = clampDesktopPetScale(2);
    `;
    expect(discoverDesktopPetConsumer(source, 'packages/topos-app/src/new-pet.ts')).toEqual(
      expect.arrayContaining([
        expect.stringContaining('敏感 owner API'),
        expect.stringContaining('桌面宠物语义'),
      ]),
    );
  });

  it('desktop-pet-size.ts 的通用 bounds/states 仍按全文件发现', () => {
    const source = `
      const bounds = [7 / 10, 2 + 2, 12 * 16];
      const states = ['idle', 'queued', 'running', 'needs-input', 'error'];
      consume(bounds, states);
    `;
    expect(
      discoverDesktopPetConsumer(source, 'packages/topos-app/src/desktop-pet-size.ts'),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('阶段判据 idle'),
        expect.stringContaining('阶段判据 needs-input'),
        expect.stringContaining('尺寸判据 0.7'),
        expect.stringContaining('尺寸判据 4'),
        expect.stringContaining('尺寸判据 192'),
      ]),
    );
  });

  it('敏感 owner import 使无宠物命名文件进入全文件判据扫描', () => {
    const source = `
      import { clampDesktopPetScale } from '@topos/plugin-desktop-pet/browser';
      const bounds = [7 / 10, 2 + 2, 12 * 16];
      const states = ['idle', 'running'];
      clampDesktopPetScale(value);
      consume(bounds, states);
    `;
    expect(discoverDesktopPetConsumer(source, 'packages/topos-app/src/renderer.ts')).toEqual(
      expect.arrayContaining([
        expect.stringContaining('阶段判据 idle'),
        expect.stringContaining('尺寸判据 192'),
      ]),
    );
  });

  it('不把通用 phase 与 scale 逻辑当成桌面宠物消费者', () => {
    const source = `
      const phase = value;
      const scaleRange = [7 / 10, 2 + 2];
      if (phase === 'running' && scaleRange.includes(value)) consume();
    `;
    expect(discoverDesktopPetConsumer(source, 'packages/topos-app/src/job-status.ts')).toEqual([]);
  });

  it('已登记消费者仍执行严格判据扫描', () => {
    const source = `
      const scale = [0.7, 4].includes(value);
      const phase = value === 'running' ? 'active' : 'idle';
    `;
    expect(
      scanDesktopPetConsumer(source, 'DesktopPet.tsx', {
        ownerImports: [],
        ownerCalls: [],
        ownsPhase: true,
        ownsScale: true,
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('阶段判据'),
        expect.stringContaining('尺寸判据'),
      ]),
    );
  });

  it('允许最小 owner import/call 和 owner 投影视觉态的既有 idle 消费', () => {
    const source = consumer(
      `const taskState = petTaskVisualStateOf(value);\nconst lit = taskState !== 'idle';`,
      'petTaskVisualStateOf',
    );
    expect(
      scanDesktopPetConsumer(source, 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual([]);
  });

  it('允许 alias owner import 直接初始化唯一 const projection', () => {
    const source = `
      import { petTaskVisualStateOf as projectTaskState } from '@topos/plugin-desktop-pet/browser';
      const taskState = projectTaskState(value);
      const lit = taskState !== 'idle';
    `;
    expect(
      scanDesktopPetConsumer(source, 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual([]);
  });

  it('policy ownerImports 是完整 named import 白名单', () => {
    const source = `
      import {
        BUILTIN_KEYFRAME_FIXES,
        BUILT_IN_ANIMATED_PETS,
        type DesktopPetVideoProfile,
      } from '@topos/plugin-desktop-pet/browser';
      consume(BUILTIN_KEYFRAME_FIXES, BUILT_IN_ANIMATED_PETS);
    `;
    expect(
      scanDesktopPetConsumer(source, 'DesktopPet.tsx', {
        ownerImports: ['BUILTIN_KEYFRAME_FIXES', 'DesktopPetVideoProfile'],
        ownerCalls: [],
        ownsPhase: true,
        ownsScale: true,
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('未允许的 owner import BUILT_IN_ANIMATED_PETS'),
      ]),
    );
  });

  it.each([
    [
      '参数 shadow',
      `
        function nested(petTaskVisualStateOf: (value: unknown) => string) {
          const taskState = petTaskVisualStateOf(value);
          return taskState !== 'idle';
        }
      `,
    ],
    [
      '局部 const shadow',
      `
        function nested() {
          const petTaskVisualStateOf = (raw: unknown) => raw;
          const taskState = petTaskVisualStateOf(value);
          return taskState !== 'idle';
        }
      `,
    ],
    [
      '局部 function shadow',
      `
        function nested() {
          function petTaskVisualStateOf(raw: unknown) { return raw; }
          const taskState = petTaskVisualStateOf(value);
          return taskState !== 'idle';
        }
      `,
    ],
  ])('真正 owner import/call 在文件别处时，%s 仍不能获得 projection 例外', (_label, body) => {
    const source = `
      import { petTaskVisualStateOf } from '@topos/plugin-desktop-pet/browser';
      petTaskVisualStateOf(value);
      ${body}
    `;
    expect(
      scanDesktopPetConsumer(source, 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据 idle')]));
  });

  it.each([
    [
      '对象解构 callee',
      `const { petTaskVisualStateOf } = helpers;
       const taskState = petTaskVisualStateOf(value);
       consume(taskState !== 'idle');`,
    ],
    [
      '数组解构 callee',
      `const [petTaskVisualStateOf] = helpers;
       const taskState = petTaskVisualStateOf(value);
       consume(taskState !== 'idle');`,
    ],
    [
      '重命名属性进入 callee 名',
      `const { project: petTaskVisualStateOf } = helpers;
       const taskState = petTaskVisualStateOf(value);
       consume(taskState !== 'idle');`,
    ],
    [
      'nested 解构 taskState',
      `const taskState = petTaskVisualStateOf(value);
       function nested({ taskState }: { taskState: string }) {
         return taskState !== 'idle';
       }
       consume(taskState, nested);`,
    ],
  ])('%s shadow 不得继承 owner projection', (_label, body) => {
    const source = `
      import { petTaskVisualStateOf } from '@topos/plugin-desktop-pet/browser';
      petTaskVisualStateOf(value);
      ${body}
    `;
    expect(
      scanDesktopPetConsumer(source, 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据 idle')]));
  });

  it('属性原名重命名离开敏感名称时不遮蔽 owner import', () => {
    const source = `
      import { petTaskVisualStateOf } from '@topos/plugin-desktop-pet/browser';
      const { petTaskVisualStateOf: localProjection } = helpers;
      const taskState = petTaskVisualStateOf(value);
      consume(localProjection, taskState !== 'idle');
    `;
    expect(
      scanDesktopPetConsumer(source, 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual([]);
  });

  it('named function expression 的递归名不能冒充 visual owner callee', () => {
    const source = `
      import { petTaskVisualStateOf } from '@topos/plugin-desktop-pet/browser';
      petTaskVisualStateOf(value);
      const project = function petTaskVisualStateOf(raw: unknown) {
        const taskState = petTaskVisualStateOf(raw);
        return taskState !== 'idle';
      };
      consume(project);
    `;
    expect(
      scanDesktopPetConsumer(source, 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据 idle')]));
  });

  it.each([
    ['class declaration', `function nested() { class taskState {} return taskState !== 'idle'; }`],
    [
      'named class expression',
      `const Holder = class taskState { static visible = taskState !== 'idle'; };`,
    ],
    [
      'enum declaration',
      `function nested() { enum taskState { idle } return taskState !== 'idle'; }`,
    ],
  ])('%s 的 taskState shadow 不继承 projection', (_label, body) => {
    const source = `
      import { petTaskVisualStateOf } from '@topos/plugin-desktop-pet/browser';
      const taskState = petTaskVisualStateOf(value);
      ${body}
      consume(taskState);
    `;
    expect(
      scanDesktopPetConsumer(source, 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据 idle')]));
  });

  it.each([
    [
      '参数',
      `function nested(isDesktopPetScale: (value: unknown) => boolean) { return isDesktopPetScale(value); }`,
    ],
    [
      '局部 const',
      `function nested() { const isDesktopPetScale = () => true; return isDesktopPetScale(value); }`,
    ],
    [
      '局部 function',
      `function nested() { function isDesktopPetScale() { return true; } return isDesktopPetScale(value); }`,
    ],
  ])('%s同名调用不能冒充 policy owner call', (_label, body) => {
    const source = `
      import { isDesktopPetScale } from '@topos/plugin-desktop-pet/browser';
      ${body}
    `;
    expect(scanDesktopPetConsumer(source, 'appearance-sync.ts', SCALE_POLICY)).toEqual(
      expect.arrayContaining([expect.stringContaining('缺少 owner 调用 isDesktopPetScale')]),
    );
  });

  it.each([
    ['对象解构', `const { isDesktopPetScale } = helpers; isDesktopPetScale(value);`],
    ['数组解构', `const [isDesktopPetScale] = helpers; isDesktopPetScale(value);`],
    [
      '重命名属性进入本地名',
      `const { check: isDesktopPetScale } = helpers; isDesktopPetScale(value);`,
    ],
  ])('%s调用不能满足 ownerCalls', (_label, body) => {
    const source = `
      import { isDesktopPetScale } from '@topos/plugin-desktop-pet/browser';
      function nested() { ${body} }
    `;
    expect(scanDesktopPetConsumer(source, 'appearance-sync.ts', SCALE_POLICY)).toEqual(
      expect.arrayContaining([expect.stringContaining('缺少 owner 调用 isDesktopPetScale')]),
    );
  });

  it('named function expression 的递归调用不能满足 ownerCalls', () => {
    const source = `
      import { isDesktopPetScale } from '@topos/plugin-desktop-pet/browser';
      const check = function isDesktopPetScale() { return isDesktopPetScale(value); };
      consume(check);
    `;
    expect(scanDesktopPetConsumer(source, 'appearance-sync.ts', SCALE_POLICY)).toEqual(
      expect.arrayContaining([expect.stringContaining('缺少 owner 调用 isDesktopPetScale')]),
    );
  });

  it('namespace computed owner 访问同时触发发现、App 严格扫描与平台扫描', () => {
    const source = `
      import * as owner from '@topos/plugin-desktop-pet/browser';
      owner['isDesktopPetScale'](value);
    `;
    expect(discoverDesktopPetConsumer(source, 'packages/topos-app/src/renderer.ts')).not.toEqual(
      [],
    );
    expect(scanDesktopPetConsumer(source, 'renderer.ts', SCALE_POLICY)).toEqual(
      expect.arrayContaining([expect.stringContaining('只允许 named import')]),
    );
    expect(scanDesktopPetPlatformSource(source, 'packages/topos-core/src/renderer.ts')).toEqual(
      expect.arrayContaining([expect.stringContaining('平台引用 owner module')]),
    );
  });

  it.each([
    [
      'default import',
      `import owner from '@topos/plugin-desktop-pet/browser'; consume(owner);`,
      '只允许 named import',
    ],
    ['side-effect import', `import '@topos/plugin-desktop-pet/browser';`, '只允许 named import'],
    ['dynamic import', `void import('@topos/plugin-desktop-pet/browser');`, 'dynamic import'],
    ['require', `const owner = require('@topos/plugin-desktop-pet/browser');`, '不允许 require'],
    [
      'import equals',
      `import owner = require('@topos/plugin-desktop-pet/browser'); consume(owner);`,
      'import equals',
    ],
    [
      'named re-export',
      `export { isDesktopPetScale } from '@topos/plugin-desktop-pet/browser';`,
      'owner re-export isDesktopPetScale',
    ],
    ['star re-export', `export * from '@topos/plugin-desktop-pet/browser';`, 'owner re-export *'],
    [
      'namespace re-export',
      `export * as owner from '@topos/plugin-desktop-pet/browser';`,
      'owner re-export * as owner',
    ],
    [
      'dynamic import 多参数',
      `void import('@topos/plugin-desktop-pet/browser', { with: { type: 'json' } });`,
      'dynamic import',
    ],
    [
      'require 多参数',
      `const owner = require('@topos/plugin-desktop-pet/browser', cache);`,
      '不允许 require',
    ],
    [
      '常量拼接 require',
      `const owner = require('@topos/plugin-' + 'desktop-pet/browser');`,
      '不允许 require',
    ],
  ])('%s owner module 用法 fail closed', (_label, source, expected) => {
    expect(discoverDesktopPetConsumer(source, 'packages/topos-app/src/renderer.ts')).not.toEqual(
      [],
    );
    expect(scanDesktopPetConsumer(source, 'renderer.ts', SCALE_POLICY)).toEqual(
      expect.arrayContaining([expect.stringContaining(expected)]),
    );
    expect(scanDesktopPetPlatformSource(source, 'packages/topos-host/src/renderer.ts')).not.toEqual(
      [],
    );
  });

  it.each([
    [
      '静态可折叠 TemplateExpression',
      "void import(`@topos/${'plugin-desktop-pet'}/browser`);",
      'dynamic import',
    ],
    [
      'module.require',
      `const owner = module.require('@topos/plugin-desktop-pet/browser');`,
      'module.require',
    ],
    [
      'require.resolve',
      `const ownerPath = require.resolve('@topos/plugin-desktop-pet/browser');`,
      'require.resolve',
    ],
    [
      'ImportTypeNode.argument',
      `type OwnerSnapshot = import('@topos/plugin-desktop-pet/browser').DesktopPetSnapshot;`,
      'import type',
    ],
    [
      'computed module require',
      `const owner = module['require']('@topos/plugin-desktop-pet/browser');`,
      'module.require',
    ],
    [
      'computed require resolve',
      `const ownerPath = require['resolve']('@topos/plugin-desktop-pet/browser');`,
      'require.resolve',
    ],
    [
      'globalThis.require',
      `const owner = globalThis.require('@topos/plugin-desktop-pet/browser');`,
      'globalThis.require',
    ],
  ])('%s 在 discovery/consumer/platform 三路均 fail closed', (_label, source, expected) => {
    expect(discoverDesktopPetConsumer(source, 'packages/topos-app/src/loader.ts')).not.toEqual([]);
    expect(scanDesktopPetConsumer(source, 'loader.ts', SCALE_POLICY)).toEqual(
      expect.arrayContaining([expect.stringContaining(expected)]),
    );
    expect(scanDesktopPetPlatformSource(source, 'packages/topos-core/src/loader.ts')).toEqual(
      expect.arrayContaining([expect.stringContaining('平台引用 owner module')]),
    );
  });

  it.each([
    [
      'createRequire 别名 loader 直接调用',
      `import { createRequire as makeRequire } from 'node:module';
const loader = makeRequire(import.meta.url);
loader('@topos/plugin-desktop-pet/browser');`,
    ],
    [
      'createRequire 别名 loader optional call',
      `import { createRequire as makeRequire } from 'node:module';
const loader = makeRequire(import.meta.url);
loader?.('@topos/plugin-desktop-pet/browser');`,
    ],
    [
      'createRequire 别名 loader.resolve',
      `import { createRequire as makeRequire } from 'node:module';
const loader = makeRequire(import.meta.url);
loader.resolve('@topos/plugin-desktop-pet/browser');`,
    ],
    [
      'createRequire 别名 loader computed resolve',
      `import { createRequire as makeRequire } from 'node:module';
const loader = makeRequire(import.meta.url);
loader['resolve']('@topos/plugin-desktop-pet/browser');`,
    ],
    [
      'createRequire 结果直接调用',
      `import { createRequire } from 'node:module';
createRequire(import.meta.url)('@topos/plugin-desktop-pet/browser');`,
    ],
    [
      'globalThis.require.resolve',
      `globalThis.require.resolve('@topos/plugin-desktop-pet/browser');`,
    ],
    ['非首位静态 owner 参数', `register(loader, '@topos/plugin-desktop-pet/browser');`],
  ])('%s 的静态 owner 参数在三路均 fail closed', (_label, source) => {
    expect(discoverDesktopPetConsumer(source, 'packages/topos-app/src/loader.ts')).not.toEqual([]);
    expect(scanDesktopPetConsumer(source, 'loader.ts', SCALE_POLICY)).toEqual(
      expect.arrayContaining([expect.stringContaining('不允许调用参数引用 owner module')]),
    );
    expect(scanDesktopPetPlatformSource(source, 'packages/topos-core/src/loader.ts')).toEqual(
      expect.arrayContaining([expect.stringContaining('平台引用 owner module')]),
    );
  });

  it.each([
    ['局部 const', `const owner = '@topos/plugin-' + 'desktop-pet/browser';`],
    ['数组容器', `const owners = ['@topos/plugin-desktop-pet/browser'];`],
    ['对象容器', 'const config = { owner: `@topos/plugin-desktop-pet/browser` };'],
    ['Set 容器', "const owners = new Set([`@topos/${'plugin-desktop-pet'}/browser`]);"],
    ['条件表达式', `const selected = enabled ? '@topos/plugin-desktop-pet/browser' : fallback;`],
    ['参数缺省值', `function load(owner = '@topos/plugin-desktop-pet/browser') { return owner; }`],
  ])('%s 中的静态 owner 字符串在三路均 fail closed', (_label, source) => {
    expect(discoverDesktopPetConsumer(source, 'packages/topos-app/src/registry.ts')).not.toEqual(
      [],
    );
    expect(scanDesktopPetConsumer(source, 'registry.ts', SCALE_POLICY)).toEqual(
      expect.arrayContaining([expect.stringContaining('不允许局部静态 owner module')]),
    );
    expect(scanDesktopPetPlatformSource(source, 'packages/topos-core/src/registry.ts')).toEqual(
      expect.arrayContaining([expect.stringContaining('平台引用 owner module')]),
    );
  });

  it('合法 named import 与 named re-export 仍只由精确 policy 裁决', () => {
    const source = `
      import { isDesktopPetScale } from '@topos/plugin-desktop-pet/browser';
      export { isDesktopPetScale } from '@topos/plugin-desktop-pet/browser';
      isDesktopPetScale(value);
    `;
    expect(
      scanDesktopPetConsumer(source, 'owner-bridge.ts', {
        ownerImports: ['isDesktopPetScale'],
        ownerCalls: ['isDesktopPetScale'],
        ownerReExports: ['isDesktopPetScale'],
        ownsPhase: false,
        ownsScale: false,
      }),
    ).toEqual([]);
  });

  it('不因变量碰巧名为 taskState 而放过 idle 判据', () => {
    const source = consumer(
      `const taskState = value;\nconst lit = taskState !== 'idle';`,
      'petTaskVisualStateOf',
    );
    expect(
      scanDesktopPetConsumer(source, 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据 idle')]));
  });

  it('嵌套同名 shadow 不继承外层 visual projection 的 idle 例外', () => {
    const source = consumer(
      `
        const taskState = petTaskVisualStateOf(value);
        function nested(taskState: string) {
          return taskState !== 'idle';
        }
        consume(taskState, nested);
      `,
      'petTaskVisualStateOf',
    );
    expect(
      scanDesktopPetConsumer(source, 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据 idle')]));
  });

  it.each([
    [
      '同作用域 owner 后第二个 var 同名',
      `
        const taskState = petTaskVisualStateOf(value);
        var taskState;
        consume(taskState !== 'idle');
      `,
    ],
    [
      'nested 先比较后 var 同名',
      `
        const taskState = petTaskVisualStateOf(value);
        function nested() {
          const visible = taskState !== 'idle';
          var taskState;
          return visible;
        }
        consume(nested);
      `,
    ],
    [
      'let owner 后赋原始 phase',
      `
        let taskState = petTaskVisualStateOf(value);
        taskState = value;
        consume(taskState !== 'idle');
      `,
    ],
  ])('%s 时 visual projection idle 例外失效', (_label, body) => {
    expect(
      scanDesktopPetConsumer(consumer(body, 'petTaskVisualStateOf'), 'PetShell.tsx', {
        ownerImports: ['petTaskVisualStateOf'],
        ownerCalls: ['petTaskVisualStateOf'],
        ownsPhase: true,
        ownsScale: false,
        allowIdleVisualComparison: true,
      }),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据 idle')]));
  });

  it('窄 AST 例外只放过逐字匹配的非所有权常量', () => {
    const policy: DesktopPetConsumerPolicy = {
      ownerImports: [],
      ownerCalls: [],
      ownsPhase: false,
      ownsScale: true,
      scaleExceptions: [
        'function:render|FunctionDeclaration[0]/Block[1]/ExpressionStatement[0]/CallExpression[0]/FirstLiteralToken[1]|FirstLiteralToken:4@CallExpression:value.toFixed(4)|#1',
      ],
    };
    expect(
      scanDesktopPetConsumer(`function render() { value.toFixed(4); }`, 'pet-renderer.ts', policy),
    ).toEqual([]);
    expect(
      scanDesktopPetConsumer(
        `function render() { value.toFixed(4); const bounds = [4]; }`,
        'pet-renderer.ts',
        policy,
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物尺寸判据 4')]));
    expect(
      scanDesktopPetConsumer(
        `function render() { function nested() { value.toFixed(4); } nested(); }`,
        'pet-renderer.ts',
        policy,
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物尺寸判据 4')]));
    expect(
      scanDesktopPetConsumer(
        `function render() { const nested = () => value.toFixed(4); nested(); }`,
        'pet-renderer.ts',
        policy,
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物尺寸判据 4')]));
    expect(
      scanDesktopPetConsumer(
        `function render() { if (enabled) { value.toFixed(4); } }`,
        'pet-renderer.ts',
        policy,
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物尺寸判据 4')]));
  });

  it('窄 AST 阶段例外不会放过相同字面量的通用 states', () => {
    const policy: DesktopPetConsumerPolicy = {
      ownerImports: [],
      ownerCalls: [],
      ownsPhase: true,
      ownsScale: false,
      phaseExceptions: [
        "function:render|FunctionDeclaration[0]/Block[1]/ExpressionStatement[0]/CallExpression[0]/StringLiteral[1]|StringLiteral:'idle'@CallExpression:this.play('idle',{})|#1",
      ],
    };
    expect(
      scanDesktopPetConsumer(
        `function render() { this.play('idle', {}); }`,
        'pet-director.ts',
        policy,
      ),
    ).toEqual([]);
    expect(
      scanDesktopPetConsumer(
        `function render() { this.play('idle', {}); const states = ['idle']; }`,
        'pet-director.ts',
        policy,
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据 idle')]));
    expect(
      scanDesktopPetConsumer(
        `function render() { function nested() { this.play('idle', {}); } nested(); }`,
        'pet-director.ts',
        policy,
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining('本地宠物阶段判据 idle')]));
  });
});
