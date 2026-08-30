/**
 * 内核插件的清单：**它声明要往注册表里加什么**。
 *
 * 不是"我要什么权限"——内核级插件的权限就是 core 的权限，没有可声明的余地。
 * 声明的是"我要加什么"，因为那正是确认卡片上要念给用户听的东西。
 *
 * 末尾那条跳闸原本住在 `node-plugin-source.test.ts`（沙箱那一路的清单来源，已随整条
 * 机制退役）。**它守的东西一个字没过期，而且现在更要紧**：内核路真的会 `import()`
 * 那个入口，因此"先把它列出来、再问要不要跑"只有在解析层拿不到任何加载手段时才成立。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { PLUGIN_KERNEL_MANIFEST_FIELD, parseKernelPluginManifest } from '@/plugin/manifest';
import { PluginError } from '@/plugin/types';

function pkg(kernel: unknown, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    name: '@acme/thing',
    version: '1.2.3',
    ...extra,
    [PLUGIN_KERNEL_MANIFEST_FIELD]: kernel,
  });
}

const declaration = {
  entry: 'dist/index.mjs',
  registers: {
    tools: ['acme_search'],
    events: ['acme.finding'],
    interceptors: [{ id: 'beforeStep', order: 110 }],
  },
};

const emptyVerticalRegisters = {
  capabilities: [],
  control: [],
  cli: [],
  lifecycle: [],
  diagnostics: [],
  services: [],
  runtime: [],
  presentations: [],
};

describe('内核插件清单：声明的是"要注册什么"', () => {
  it('拦截阶段显式保留，省略兼容旧清单，未知阶段拒绝', () => {
    const registers = { interceptors: [{ id: 'prepare', order: 120, phase: 'preparation' }] };
    expect(
      parseKernelPluginManifest(pkg({ entry: 'index.js', registers })).registers.interceptors,
    ).toEqual(registers.interceptors);
    expect(() =>
      parseKernelPluginManifest(
        pkg({
          entry: 'index.js',
          registers: { interceptors: [{ id: 'prepare', order: 120, phase: 'privileged' }] },
        }),
      ),
    ).toThrow(PluginError);
  });
  it('前端只有一个事务入口，多个入口必须在包内聚合', () => {
    expect(() =>
      parseKernelPluginManifest(
        pkg({ entry: 'index.js', registers: { ui: ['ui/a.js', 'ui/b.js'] } }),
      ),
    ).toThrow(PluginError);
  });
  it('包名即插件 id，声明里的三张注册表原样读出来', () => {
    const manifest = parseKernelPluginManifest(pkg(declaration));

    expect(manifest).toEqual({
      id: '@acme/thing',
      version: '1.2.3',
      entry: 'dist/index.mjs',
      registers: {
        tools: ['acme_search'],
        events: ['acme.finding'],
        interceptors: [{ id: 'beforeStep', order: 110 }],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
        ...emptyVerticalRegisters,
      },
    });
  });

  it('每一张表都可以缺席，但**不能全空**——什么都不注册的包照样会在 import 时跑任意代码', () => {
    const partial = parseKernelPluginManifest(
      pkg({ entry: 'index.mjs', registers: { events: ['acme.finding'] } }),
    );

    expect(partial.registers).toEqual({
      tools: [],
      events: ['acme.finding'],
      interceptors: [],
      experts: [],
      ui: [],
      prompts: [],
      commands: [],
      ...emptyVerticalRegisters,
    });
    expect(() => parseKernelPluginManifest(pkg({ entry: 'index.mjs', registers: {} }))).toThrow(
      PluginError,
    );
  });

  it('没有内核声明字段的包不是内核插件——不能退化成"一个什么都不注册的插件"', () => {
    expect(() => parseKernelPluginManifest(JSON.stringify({ name: 'a', version: '1' }))).toThrow(
      PluginError,
    );
  });

  it('声明里有不认识的键即报错：一个被静默忽略的键会让作者以为自己配了什么', () => {
    expect(() =>
      parseKernelPluginManifest(pkg({ ...declaration, capabilities: ['network'] })),
    ).toThrow(PluginError);
  });

  it('入口越出包根即拒——拿包外的文件冒充入口等于让它套用这个包被批过的授信', () => {
    expect(() =>
      parseKernelPluginManifest(pkg({ ...declaration, entry: '../../etc/evil.mjs' })),
    ).toThrow(PluginError);
  });

  it('工具名要能原样进模型工具表，不合法的名字在装的时候就说破', () => {
    expect(() =>
      parseKernelPluginManifest(pkg({ ...declaration, registers: { tools: ['acme search'] } })),
    ).toThrow(PluginError);
  });

  /**
   * **一个只贡献专家的包必须装得进。**
   *
   * 这是 `topos-expert-market` D2 的前置：专家插件既不注册工具也不注册拦截器，
   * 而"三张表全空即拒"当初把它一并拒在门外。改的是判定的**全集**，不是放松它。
   */
  it('只声明专家的包过得了解析：全空判定按 registers 的全集算，不是按最早那三张表', () => {
    const manifest = parseKernelPluginManifest(
      pkg({ entry: 'index.mjs', registers: { experts: ['pixel'] } }),
    );

    expect(manifest.registers).toEqual({
      tools: [],
      events: [],
      interceptors: [],
      experts: ['pixel'],
      ui: [],
      prompts: [],
      commands: [],
      ...emptyVerticalRegisters,
    });
  });

  /**
   * `KERNEL_REGISTER_KEYS` 五栏 → 七栏，新增 `prompts` 与 `commands`。全空判定
   * 必须按新的七档全集算，不能停在旧的五档——否则一个只贡献提示词节或只贡献
   * 命令的包会被"你什么都没注册"拒之门外，而它恰恰注册了东西。
   */
  it('只声明 prompts 的包过得了解析：七档全空判定不漏掉新加的这一档', () => {
    const manifest = parseKernelPluginManifest(
      pkg({
        entry: 'index.mjs',
        registers: { prompts: [{ id: 'acme.guide', order: 60, when: 'plugin.acme_thing' }] },
      }),
    );

    expect(manifest.registers).toEqual({
      tools: [],
      events: [],
      interceptors: [],
      experts: [],
      ui: [],
      prompts: [{ id: 'acme.guide', order: 60, when: 'plugin.acme_thing' }],
      commands: [],
      ...emptyVerticalRegisters,
    });
  });

  it('只声明 commands 的包过得了解析', () => {
    const manifest = parseKernelPluginManifest(
      pkg({ entry: 'index.mjs', registers: { commands: ['acme_status'] } }),
    );

    expect(manifest.registers).toEqual({
      tools: [],
      events: [],
      interceptors: [],
      experts: [],
      ui: [],
      prompts: [],
      commands: ['acme_status'],
      ...emptyVerticalRegisters,
    });
  });

  it('全集里每一张表都空了才拒——什么都不注册的包照样会在 import 时跑任意代码', () => {
    expect(() => parseKernelPluginManifest(pkg({ entry: 'index.mjs', registers: {} }))).toThrow(
      PluginError,
    );
  });

  /**
   * 专家名会被当成 `<name>.json` 去取。一个带路径分隔符的名字在**声明**里就该被
   * 说破：卡片上念出来的那一行若是 `../../etc/passwd`，用户读到的与系统认的不是
   * 同一件事。
   */
  it('专家名要过安全片段校验：卡片上不许出现一个看着像路径的"名字"', () => {
    expect(() =>
      parseKernelPluginManifest(pkg({ entry: 'index.mjs', registers: { experts: ['../evil'] } })),
    ).toThrow(PluginError);
  });

  /**
   * `registers.ui` 是**这个插件有一段与应用同权限的前端代码**这句话本身
   * （宿主据它决定发不发可执行 JS）。入口越出包根即拒，与 `entry` 同一条规矩。
   */
  it('前端入口越出包根即拒：它与 entry 是同一条"不得拿包外的文件冒充"', () => {
    expect(() =>
      parseKernelPluginManifest(
        pkg({ entry: 'index.mjs', registers: { ui: ['../../other/ui/index.js'] } }),
      ),
    ).toThrow(PluginError);
  });

  it('重复的注册名去重但保留声明顺序：顺序是念给用户听的那个顺序', () => {
    const manifest = parseKernelPluginManifest(
      pkg({ entry: 'index.mjs', registers: { tools: ['b_tool', 'a_tool', 'b_tool'] } }),
    );

    expect(manifest.registers.tools).toEqual(['b_tool', 'a_tool']);
  });

  it('registers 里不认识的键报错时把七档全部列成可选项', () => {
    let caught: unknown;
    try {
      parseKernelPluginManifest(
        pkg({
          entry: 'index.mjs',
          registers: { toolz: ['x'] } as unknown as Record<string, unknown>,
        }),
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PluginError);
    const message = (caught as PluginError).message;
    for (const key of [
      'tools',
      'events',
      'interceptors',
      'experts',
      'ui',
      'prompts',
      'commands',
      'capabilities',
      'control',
      'cli',
      'lifecycle',
      'diagnostics',
      'services',
      'runtime',
    ]) {
      expect(message).toContain(key);
    }
  });

  it('纵向贡献可以单独声明，且参与全空判定', () => {
    const manifest = parseKernelPluginManifest(
      pkg({ entry: 'index.mjs', registers: { control: ['list'], lifecycle: ['scheduler'] } }),
    );

    expect(manifest.registers.control).toEqual(['list']);
    expect(manifest.registers.lifecycle).toEqual(['scheduler']);
  });
});

/**
 * `registers.prompts` 与其余六栏形状不同：其余是纯名字数组，这一档每一项要带
 * id、order、when——三者都要能被授信确认卡念出来（`design.md` 第四节）。
 *
 * **`when` 语义校验不在这里**：设计要求它只许引用本插件那个合成标志
 * 那个合成标志，但它由组合根在装配阶段合成、只有那时才知道
 * `promptContext.flags` 里有什么。这里只保证它是一个非空字符串——形状对，
 * 不代表语义对，语义校验是装配阶段的事。
 */
describe('registers.prompts：形状与其余六栏不同，每一项带 id / order / when', () => {
  const withPrompts = (prompts: unknown) =>
    pkg({ entry: 'index.mjs', registers: { prompts } as unknown as Record<string, unknown> });

  it('合法的一项被原样读出来', () => {
    const manifest = parseKernelPluginManifest(
      withPrompts([{ id: 'acme.guide', order: 60, when: 'plugin.acme_thing' }]),
    );

    expect(manifest.registers.prompts).toEqual([
      { id: 'acme.guide', order: 60, when: 'plugin.acme_thing' },
    ]);
  });

  it('多项按声明顺序原样读出来', () => {
    const manifest = parseKernelPluginManifest(
      withPrompts([
        { id: 'acme.guide', order: 60, when: 'plugin.acme_thing' },
        { id: 'acme.tips', order: 61, when: '!plugin.acme_thing' },
      ]),
    );

    expect(manifest.registers.prompts).toEqual([
      { id: 'acme.guide', order: 60, when: 'plugin.acme_thing' },
      { id: 'acme.tips', order: 61, when: '!plugin.acme_thing' },
    ]);
  });

  it('registers.prompts 本身必须是数组', () => {
    expect(() => parseKernelPluginManifest(withPrompts({ id: 'acme.guide' }))).toThrow(PluginError);
  });

  it('一项缺 id 即拒', () => {
    expect(() =>
      parseKernelPluginManifest(withPrompts([{ order: 60, when: 'plugin.acme_thing' }])),
    ).toThrow(PluginError);
  });

  it('一项缺 order 即拒', () => {
    expect(() =>
      parseKernelPluginManifest(withPrompts([{ id: 'acme.guide', when: 'plugin.acme_thing' }])),
    ).toThrow(PluginError);
  });

  it('order 不是整数即拒', () => {
    expect(() =>
      parseKernelPluginManifest(
        withPrompts([{ id: 'acme.guide', order: 60.5, when: 'plugin.acme_thing' }]),
      ),
    ).toThrow(PluginError);
  });

  it('一项缺 when 即拒——它是确认卡片要念出来的三件事之一', () => {
    expect(() => parseKernelPluginManifest(withPrompts([{ id: 'acme.guide', order: 60 }]))).toThrow(
      PluginError,
    );
  });

  it('一项里有不认识的键即拒', () => {
    expect(() =>
      parseKernelPluginManifest(
        withPrompts([{ id: 'acme.guide', order: 60, when: 'plugin.acme_thing', extra: 1 }]),
      ),
    ).toThrow(PluginError);
  });
});

describe('registers.commands：命令名', () => {
  it('合法的命令名被原样读出来', () => {
    const manifest = parseKernelPluginManifest(
      pkg({ entry: 'index.mjs', registers: { commands: ['acme_status'] } }),
    );

    expect(manifest.registers.commands).toEqual(['acme_status']);
  });

  it.each([['acme-status'], ['我的命令'], ['1status'], ['acme status']])(
    '清单里的命令名 %s 与注册时同一道判据，不合法即拒——放松这里会让确认卡片念出一个注册时必被拒的命令',
    (name) => {
      expect(() =>
        parseKernelPluginManifest(pkg({ entry: 'index.mjs', registers: { commands: [name] } })),
      ).toThrow(PluginError);
    },
  );

  it('命令名含斜杠即拒：斜杠由界面统一加，声明里带斜杠是两份说法漂移', () => {
    expect(() =>
      parseKernelPluginManifest(pkg({ entry: 'index.mjs', registers: { commands: ['/acme'] } })),
    ).toThrow(PluginError);
  });
});

/**
 * `<home>/plugins/` 是**用户手放东西的目录**：里面完全可能躺着一个随手拷进去的
 * npm 包、一个解压残骸、或者沙箱那一路退役之前装的旧插件。因此"没有 `toposKernel`
 * 字段"不是一份坏清单，而是"这个包根本不是插件"——两者必须分得开，否则那台机器
 * 每次启动都会为它们各报一次"清单都没读出来"，真正坏掉的那个于是淹在里面。
 */
describe('没有 toposKernel 字段的包：不是内核插件，也不是一份坏清单', () => {
  it('报的是 not-kernel-plugin 而不是 manifest-invalid', () => {
    let caught: unknown;
    try {
      parseKernelPluginManifest(JSON.stringify({ name: '@acme/sandboxed', version: '1.0.0' }));
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(PluginError);
    expect((caught as PluginError).code).toBe('not-kernel-plugin');
  });

  it('字段写坏了仍然是 manifest-invalid：那是一份真的坏清单，不能混进"它不走这条路"', () => {
    let caught: unknown;
    try {
      parseKernelPluginManifest(pkg('这不是对象'));
    } catch (error) {
      caught = error;
    }

    expect((caught as PluginError).code).toBe('manifest-invalid');
  });
});

describe('清单解析层上不存在任何加载插件代码的手段', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const source = path.resolve(here, '../../src/plugin/manifest.ts');

  it('manifest.ts 里没有动态 import / require', async () => {
    const code = await readFile(source, 'utf8');

    /*
     * 行为用例证明"这一次没加载"，这条证明"这条路上根本没有加载的手段"：
     * 少了它，某天有人加一句 `await import(entry)` 去取默认导出，行为用例只会在
     * 那个入口恰好会炸时才失败——而普查那一屏（`plugin.kernel.list`）之所以
     * 敢说"一行插件代码都不执行"，靠的正是这一条。
     */
    expect(code).not.toMatch(/\bimport\s*\(/);
    expect(code).not.toMatch(/\brequire\s*\(/);
    expect(code).not.toContain('createRequire');
    // 也不许经子进程绕过去。
    expect(code).not.toContain('child_process');
  });

  it('清单解析层不碰文件系统——它吃的是文本，不是路径', async () => {
    const code = await readFile(source, 'utf8');

    expect(code).not.toContain('node:fs');
  });
});
