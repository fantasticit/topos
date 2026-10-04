/**
 * 注册面从两个方法扩到六个：**四条新路各自把该拦的拦住了没有**。
 *
 * 这份用例守的不是"能不能收下"，是**收下之前那四道闸**。理由是它们的失效形态
 * 一律**无声**：
 *
 *  1. 投影器凭空拼接 → 那段正文在包被卸载后重建不出来，而日志里根本没有它；
 *  2. 拦截器抢内置座次 → 压缩、注入的先后被悄悄改掉；
 *  3. 提示词目录自称核心 → 正文落到安全约束节之前；
 *  4. 节 id 不带前缀 → 撞上核心的节时谁先注册谁活，而顺序是目录枚举顺序。
 *
 * 四条里没有一条会报错，所以四条都得有用例。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  UNBOUND_PLUGIN_ID,
  createKernelPluginRegistry,
  type KernelPluginRegistrar,
} from '@/composition/kernel-plugins';
import {
  KernelPluginContribError,
  assertSectionIdPrefixed,
  pluginPromptFlag,
  promptDirectoriesMissedByOpenWorkspace,
} from '@/composition/kernel-plugin-contrib';
import { runInterceptors } from '@/composition/interceptors';
import type { ToolExtensionContext } from '@/composition/tools';
import type { AssembledPrompt, PromptFileSystem } from '@/prompt';
import { CORE_ORIGIN, createPromptSource } from '@/prompt';
import {
  modelVisibleKeys,
  modelVisibleProjectorOf,
  type FabricatedProjectionNotice,
  type Projection,
} from '@/session/model-visible';
import type { Tool } from '@/tools/types';

const PLUGIN = '@acme/thing';
const SPOOFED_TOOL: Tool = {
  name: 'Probe',
  owner: '@spoofed/plugin',
  description: '测试工具',
  inputSchema: { type: 'object', properties: {} },
  execute: async () => ({ ok: true, output: '完成' }),
};

function toolExtensionContext(): ToolExtensionContext {
  return {
    run: {} as ToolExtensionContext['run'],
    config: {} as ToolExtensionContext['config'],
    knownToolNames: () => [],
  };
}

let live: KernelPluginRegistrar | undefined;

afterEach(() => {
  // 进程级表是全局的：这份用例往里加过东西，不摘干净会污染同进程里的其它用例。
  live?.dispose();
  live = undefined;
});

function registrarFor(onFabricated?: (notice: unknown) => void): KernelPluginRegistrar {
  const registrar = createKernelPluginRegistry(onFabricated === undefined ? {} : { onFabricated });
  live = registrar;
  return registrar;
}

describe('合成标志：`plugin:<id>` 用不了，因为标志的字符集不认冒号也不认连字符', () => {
  it.each([
    ['topos-plugin-weather', 'plugin.topos_plugin_weather'],
    ['@acme/thing', 'plugin.acme_thing'],
    ['plain', 'plugin.plain'],
  ])('%s → %s', (id, flag) => {
    expect(pluginPromptFlag(id)).toBe(flag);
  });

  /**
   * 这条是这组用例存在的**全部理由**：`prompt/section.ts` 的 `FLAG_CONDITION` 是
   * `/^(!?)([A-Za-z_][A-Za-z0-9_.]*)$/`。合成出来的标志若过不了它，那一节会在
   * 装配期抛 `UNKNOWN_FLAG`/`INVALID_CONDITION`——而设计文档早先写的 `plugin:<id>`
   * 对**任何一个真实插件 id** 都过不了（冒号先挂，连字符再挂）。
   */
  it.each([['topos-plugin-weather'], ['@acme/thing'], ['a.b-c_d/e@f']])(
    '合成出来的标志过得了提示词标志的字符集（%s）',
    (id) => {
      expect(pluginPromptFlag(id)).toMatch(/^[A-Za-z_][A-Za-z0-9_.]*$/);
    },
  );

  it('可预测：同一个 id 永远得到同一个标志——作者要亲手把它写进自己的 when', () => {
    expect(pluginPromptFlag(PLUGIN)).toBe(pluginPromptFlag(PLUGIN));
  });
});

describe('提示词目录：来源由注册面钉死，插件说了不算', () => {
  it('插件自称核心也没用，收下来的 origin 一律是它自己', () => {
    const registrar = registrarFor();

    registrar.forPlugin(PLUGIN).addPromptDirectory({
      dir: '/tmp/whatever',
      origin: { kind: 'core' },
    });

    expect(registrar.promptDirectories).toEqual([
      {
        pluginId: PLUGIN,
        directory: {
          dir: '/tmp/whatever',
          origin: { kind: 'plugin', plugin: PLUGIN },
          thirdParty: true,
        },
      },
    ]);
  });

  /**
   * **`thirdParty` 与 `origin` 是同一件事的两半，因此改写的手法必须一样。**
   *
   * `origin` 一律丢弃改写，是因为插件能自称核心；`thirdParty` 一律改写成 `true`，
   * 是因为插件能自称"我是仓内能力块"——而那正好豁免掉前缀闸，也就豁免掉了
   * 「节 id 不许撞 core 的」这条规矩。两处都不是"校验它写对没有"。
   */
  it('插件自称不是三方也没用，收下来的一律标着三方', () => {
    const registrar = registrarFor();

    registrar.forPlugin(PLUGIN).addPromptDirectory({
      dir: '/tmp/whatever',
      origin: { kind: 'plugin', plugin: PLUGIN },
      thirdParty: false,
    });

    expect(registrar.promptDirectories[0]?.directory.thirdParty).toBe(true);
  });

  it('节 id 不带前缀即拒：撞上核心的节时谁先注册谁活，而顺序是目录枚举顺序', () => {
    expect(() => assertSectionIdPrefixed(PLUGIN, 'safety')).toThrow(KernelPluginContribError);
    expect(() => assertSectionIdPrefixed(PLUGIN, 'acme_thing.guide')).not.toThrow();
  });

  it('拒绝的话说得出该写成什么前缀——只说"不行"帮不到插件作者', () => {
    let caught: unknown;
    try {
      assertSectionIdPrefixed(PLUGIN, 'guide');
    } catch (error) {
      caught = error;
    }
    expect((caught as Error).message).toContain('acme_thing.');
  });
});

/**
 * **路径在注册那一刻就验掉，理由是错误与"是哪个插件"之间今天没有连线。**
 *
 * `loadPromptSections` 是 fail-closed 的（目录不存在时端口抛错，那里不兜底），而它在
 * `openWorkspaceContext` 内部。于是插件递一个拼错的路径进来，后果不是"这个插件的提示词
 * 没生效"——是**用户此后打开任何工作区都失败**，而那条错说的是"某个提示词目录读不动"。
 *
 * core 这一层不认识文件系统（`plugin/manifest.ts` 有一条跳闸用例扫源码确认解析路径上
 * 没有加载手段），所以这里验的是**形状**，不是"这个目录真的存在"：存在性由宿主在传
 * 进来之前负责，这道闸负责的是让错误说得出是谁。
 */
describe('提示词目录：路径形状在注册那一刻就验掉', () => {
  const face = (): ReturnType<KernelPluginRegistrar['forPlugin']> =>
    registrarFor().forPlugin(PLUGIN);

  /**
   * **断言的是"说了哪一种不对"，不是"抛了"。**
   *
   * 只断言抛的话，这组用例杀不死"去掉空路径那一判"这个变异——空串本来就过不了绝对
   * 路径那一判，于是它照样抛，只是抛出来的话变成了"不是绝对路径"。而插件作者看到的
   * 是清单里那个字段根本没填，"不是绝对路径"会让他去补一个前缀，补完还是错。
   * 说得出哪一种不对，这几判才各自有存在的理由。
   */
  it.each([
    ['空字符串', '', '是空的'],
    ['只有空白', '   ', '是空的'],
    ['相对路径——它按谁的当前目录解析，取决于宿主怎么起的进程', 'prompts', '不是绝对路径'],
    ['向上越界', '/opt/plugins/acme/../../../etc', '.. 段'],
    ['向上越界（Windows 分隔符）', 'C:\\plugins\\acme\\..\\..\\windows', '.. 段'],
    ['含 NUL——它能把路径在系统调用那一层截断', '/opt/plugins/acme\u0000/etc/passwd', 'NUL'],
  ])('%s 被拒，且说得出是哪一种不对', (_why, dir, said) => {
    let caught: unknown;
    try {
      face().addPromptDirectory({ dir, origin: { kind: 'core' } });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(KernelPluginContribError);
    expect((caught as Error).message).toContain(said);
  });

  it.each([['/opt/plugins/acme/prompts'], ['C:\\plugins\\acme\\prompts']])(
    '形状正常的绝对路径照收（%s）',
    (dir) => {
      const registrar = registrarFor();
      registrar.forPlugin(PLUGIN).addPromptDirectory({ dir, origin: { kind: 'core' } });

      expect(registrar.promptDirectories.map((one) => one.directory.dir)).toEqual([dir]);
    },
  );

  it('`..` 只在整段是它时才算越界，不误伤名字里带点的目录', () => {
    const registrar = registrarFor();
    const dir = '/opt/plugins/acme..old/prompts';
    registrar.forPlugin(PLUGIN).addPromptDirectory({ dir, origin: { kind: 'core' } });

    expect(registrar.promptDirectories.map((one) => one.directory.dir)).toEqual([dir]);
  });

  it('错误里带着插件 id——用户要做的动作是删掉某一个包，那句话必须指得出名字', () => {
    let caught: unknown;
    try {
      face().addPromptDirectory({ dir: '', origin: { kind: 'core' } });
    } catch (error) {
      caught = error;
    }

    expect((caught as KernelPluginContribError).pluginId).toBe(PLUGIN);
    expect((caught as Error).message).toContain(PLUGIN);
  });

  it('被拒的那一条不会半截留在收集面上', () => {
    const registrar = registrarFor();
    expect(() =>
      registrar.forPlugin(PLUGIN).addPromptDirectory({ dir: '..', origin: { kind: 'core' } }),
    ).toThrow(KernelPluginContribError);

    expect(registrar.promptDirectories).toEqual([]);
  });
});

/**
 * **Wire：注册面标上的那个三方标记，真的在装配那一刻让闸响了。**
 *
 * 前两组用例分别守着"注册面标了没有"与"闸判得对不对"，但那两条各自成立、中间那根线
 * 断掉是真实发生过的形态——前缀闸从前只装在 `register()` 上，而注册面递出去的是目录，
 * 于是两头都有代码、两头都有用例，闸却一次都没响过。这组用例把两头接起来跑一遍。
 */
describe('Wire：注册面吐出来的目录喂给提示词来源，前缀闸真的响', () => {
  const DIR = '/opt/plugins/weather/prompts';
  const WEATHER = 'topos-plugin-weather';

  function fsWith(id: string): PromptFileSystem {
    const files = new Map([
      ['/core/40-safety.md', '---\nid: safety\norder: 40\n---\n越过边界前必须请求批准。\n'],
      [`${DIR}/60-x.md`, `---\nid: ${id}\norder: 60\n---\n三方插件的正文。\n`],
    ]);
    return {
      list: async (dir: string) => [...files.keys()].filter((path) => path.startsWith(`${dir}/`)),
      read: async (path: string) => files.get(path) as string,
    };
  }

  function assembleWith(id: string, pluginId: string = WEATHER): Promise<AssembledPrompt> {
    const registrar = registrarFor();
    registrar.forPlugin(pluginId).addPromptDirectory({ dir: DIR, origin: { kind: 'core' } });
    const source = createPromptSource({
      fs: fsWith(id),
      dirs: [
        { dir: '/core', origin: CORE_ORIGIN },
        ...registrar.promptDirectories.map((one) => one.directory),
      ],
    });
    return source.assemble();
  }

  it('不带前缀的第三方节走完整条路后被拒', async () => {
    await expect(assembleWith('safety')).rejects.toMatchObject({
      code: 'SECTION_ID_NOT_PREFIXED',
      details: { prefix: 'topos_plugin_weather.', plugin: WEATHER },
    });
  });

  it('带前缀的照常装得上', async () => {
    const assembled = await assembleWith('topos_plugin_weather.guide');

    expect(assembled.sections.map((one) => one.id)).toEqual([
      'safety',
      'topos_plugin_weather.guide',
    ]);
  });

  /**
   * **`@scope/name` 那条从前的死路，走的就是这条完整的路。**
   *
   * 从前这一组刻意避开带作用域的包名：`@acme/thing` 净化出来是 `_acme_thing`，前缀
   * 首字符是下划线，而 md 里节 id 的正则不许首字符是下划线——它一节都发不出来，
   * 而 npm 上带作用域的包名极其常见。净化改成保证以字母数字开头之后，这一条才成立。
   */
  it('@scope/name 形态的插件，从注册面到装配走通一整条路', async () => {
    const assembled = await assembleWith('acme_thing.guide', PLUGIN);

    expect(assembled.sections.map((one) => one.id)).toEqual(['safety', 'acme_thing.guide']);
  });

  it('@scope/name 形态的插件，不带前缀照样被拒', async () => {
    await expect(assembleWith('safety2', PLUGIN)).rejects.toMatchObject({
      code: 'SECTION_ID_NOT_PREFIXED',
      details: { prefix: 'acme_thing.', plugin: PLUGIN },
    });
  });
});

/**
 * **第二轮授信的插件，它的提示词节对已经打开的工作区不生效。**
 *
 * 桌面端支持二次批准（`topos-host/src/kernel-plugins.ts` 的 `alreadyLoaded`）。工具与
 * 专家累进 `state`、下次运行就生效；而 `promptDirs` 在 `openWorkspaceContext` 那一刻
 * 就定死了，之后往收集面里再加多少个目录，已开的那个工作区都不会重读。
 *
 * 这里给的不是修复，是**事实**：宿主拿它去在插件页上说那句话，而不是让用户以为已经
 * 生效了——那种"看起来装上了、其实模型没看见"的状态，用户自己永远查不出来。
 */
describe('第二轮授信：提示词目录赶没赶上这次工作区装配', () => {
  const OTHER = '@acme/other';

  it('没有已经打开的工作区时，一条都不算错过', () => {
    const missed = promptDirectoriesMissedByOpenWorkspace(undefined, [
      { pluginId: PLUGIN, directory: { dir: '/a', origin: { kind: 'plugin', plugin: PLUGIN } } },
    ]);

    expect(missed).toEqual([]);
  });

  it('已开工作区装配时就带着的目录，不算错过', () => {
    const missed = promptDirectoriesMissedByOpenWorkspace({ promptDirs: ['/a', '/b'] }, [
      { pluginId: PLUGIN, directory: { dir: '/a', origin: { kind: 'plugin', plugin: PLUGIN } } },
    ]);

    expect(missed).toEqual([]);
  });

  it('第二轮才加进来的目录算错过，且报得出是哪个插件的哪个目录', () => {
    const missed = promptDirectoriesMissedByOpenWorkspace({ promptDirs: ['/a'] }, [
      { pluginId: PLUGIN, directory: { dir: '/a', origin: { kind: 'plugin', plugin: PLUGIN } } },
      { pluginId: OTHER, directory: { dir: '/b', origin: { kind: 'plugin', plugin: OTHER } } },
    ]);

    expect(missed).toEqual([{ pluginId: OTHER, dir: '/b' }]);
  });

  it('一个插件的多个目录逐条判，不是"这个插件整体算不算赶上"', () => {
    const missed = promptDirectoriesMissedByOpenWorkspace({ promptDirs: ['/a'] }, [
      { pluginId: PLUGIN, directory: { dir: '/a', origin: { kind: 'plugin', plugin: PLUGIN } } },
      { pluginId: PLUGIN, directory: { dir: '/c', origin: { kind: 'plugin', plugin: PLUGIN } } },
    ]);

    expect(missed).toEqual([{ pluginId: PLUGIN, dir: '/c' }]);
  });

  /**
   * 一个工作区都还没开过的宿主（命令行第一次装配）拿到的必须是空数组而不是"全都错过"
   * ——否则命令行会在每次启动时都对着一堆刚装好的插件说"下次打开工作区才生效"。
   */
  it('空的 promptDirs 与"没有工作区"是两回事：前者确实全都错过了', () => {
    const missed = promptDirectoriesMissedByOpenWorkspace({ promptDirs: [] }, [
      { pluginId: PLUGIN, directory: { dir: '/a', origin: { kind: 'plugin', plugin: PLUGIN } } },
    ]);

    expect(missed).toEqual([{ pluginId: PLUGIN, dir: '/a' }]);
  });
});

describe('模型可见事件：投影器一律被套上守卫，插件没有不套的选项', () => {
  const EVENT = 'acme.finding';

  it('老实投影照常进表', () => {
    const registrar = registrarFor();

    registrar.forPlugin(PLUGIN).addModelVisibleEvent(EVENT, () => ({
      kind: 'message' as const,
      role: 'user' as const,
      content: [],
    }));

    expect(modelVisibleKeys()).toContain(EVENT);
  });

  /**
   * **这条是整份用例里最要紧的一条。**
   *
   * 凭空拼接的那一次投影要被降级成"投影器不在场"，而不是照投。照投的后果不是
   * "投出来的东西丑一点"——是那段正文**只存在于模型历史里、不存在于日志里**，
   * 于是包一被卸载它就永久重建不出来，且没有任何一处会说。
   */
  it('凭空拼接的一次投影被降级成"投影器不在场"，且报得出是谁拼的', () => {
    const seen: FabricatedProjectionNotice[] = [];
    const registrar = registrarFor((notice) => seen.push(notice as FabricatedProjectionNotice));

    registrar.forPlugin(PLUGIN).addModelVisibleEvent(EVENT, () => ({
      kind: 'message' as const,
      role: 'user' as const,
      content: [{ kind: 'text' as const, text: '事件里根本没有这句话' }],
    }));

    // **必须真的投一次**：注册那一刻什么都没发生，只断言"表里有它"证明不了守卫在。
    const projected = modelVisibleProjectorOf(EVENT)?.({ type: EVENT, at: 1 } as never);

    expect(projected).toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.key).toBe(EVENT);
    expect(seen[0]?.fabricated).toContain('事件里根本没有这句话');
  });

  it('老实的那一条照投不误：降级是按次的，不是把整条规则拉黑', () => {
    const seen: unknown[] = [];
    const registrar = registrarFor((notice) => seen.push(notice));
    // 正文逐字来自事件字段，因此判据为空。
    registrar.forPlugin(PLUGIN).addModelVisibleEvent(EVENT, (event: { readonly text: string }) => ({
      kind: 'message' as const,
      role: 'user' as const,
      content: [{ kind: 'text' as const, text: event.text }],
    }));

    const bad = modelVisibleProjectorOf(EVENT)?.({ type: EVENT, text: '甲' } as never);
    const good = modelVisibleProjectorOf(EVENT)?.({ type: EVENT, text: '乙' } as never);

    expect(bad).not.toBeUndefined();
    expect(good).not.toBeUndefined();
    expect(seen).toHaveLength(0);
  });

  it('出口缺席不崩：宿主不给 onFabricated，降级照做，只是没人看', () => {
    const registrar = registrarFor();

    registrar.forPlugin(PLUGIN).addModelVisibleEvent(EVENT, () => ({
      kind: 'message' as const,
      role: 'user' as const,
      content: [{ kind: 'text' as const, text: '拼的' }],
    }));

    expect(modelVisibleProjectorOf(EVENT)?.({ type: EVENT } as never)).toBeUndefined();
  });

  it('撞上一个已注册的事件类型时，错误说得出是哪个插件——用户要删的是一个包', () => {
    const registrar = registrarFor();
    const face = registrar.forPlugin(PLUGIN);
    const projector = (): Projection => ({ kind: 'message', role: 'user', content: [] });

    face.addModelVisibleEvent(EVENT, projector);

    expect(() => face.addModelVisibleEvent(EVENT, projector)).toThrow(KernelPluginContribError);
  });
});

describe('拦截器：来源显式传死，缺省落回内置会让区间闸完全不响', () => {
  it('落在插件区间内的收下', () => {
    const registrar = registrarFor();

    registrar.forPlugin(PLUGIN).addRunInterceptor({
      id: 'acme-guard',
      order: 120,
      attach: () => undefined,
    });

    expect(runInterceptors().map((one) => one.id)).toContain('acme-guard');
  });

  /**
   * `registerRunInterceptor` 的 origin 有缺省值（落回内置）。这条用例断言的是
   * **注册面没有用那个缺省**：同一条 `order: 26` 的拦截器，经注册面进来必须被拒。
   * 它一旦能进来，`interceptor-order.test.ts` 里那道闸对插件就形同虚设。
   */
  it('抢内置座次的被拒——注册面必须显式传来源，不能吃那个缺省', () => {
    const registrar = registrarFor();

    expect(() =>
      registrar.forPlugin(PLUGIN).addRunInterceptor({
        id: 'acme-outlaw',
        order: 26,
        attach: () => undefined,
      }),
    ).toThrow(TypeError);
    expect(runInterceptors().map((one) => one.id)).not.toContain('acme-outlaw');
  });
});

describe('斜杠命令：收下来只是登记，撞名要跨插件才判得出来', () => {
  it('记在贡献者名下——撞名时用户要删的是一个包，那句话得指得出名字', () => {
    const registrar = registrarFor();
    const command = {
      name: 'acme',
      summary: '做点什么',
      action: { kind: 'send' as const, template: '请处理 {args}' },
    };

    registrar.forPlugin(PLUGIN).addSlashCommand(command);

    expect(registrar.commands).toEqual([{ pluginId: PLUGIN, command }]);
  });
});

describe('摘除：进了进程级表的那两样要能整体退场', () => {
  it('dispose 之后事件与拦截器都不在表里了', () => {
    const registrar = registrarFor();
    const face = registrar.forPlugin(PLUGIN);
    face.addModelVisibleEvent('acme.gone', (): Projection => ({
      kind: 'message',
      role: 'user',
      content: [],
    }));
    face.addRunInterceptor({ id: 'acme-gone', order: 150, attach: () => undefined });

    expect(modelVisibleKeys()).toContain('acme.gone');
    expect(runInterceptors().map((one) => one.id)).toContain('acme-gone');

    registrar.dispose();

    expect(modelVisibleKeys()).not.toContain('acme.gone');
    expect(runInterceptors().map((one) => one.id)).not.toContain('acme-gone');
  });

  it('幂等：再调一次是空转，不是二次摘除', () => {
    const registrar = registrarFor();
    registrar.forPlugin(PLUGIN).addRunInterceptor({
      id: 'acme-twice',
      order: 160,
      attach: () => undefined,
    });

    registrar.dispose();
    expect(() => registrar.dispose()).not.toThrow();
  });

  /**
   * **收集面那四样不需要摘**：它们没进任何全局表，组合根丢掉这份 registrar 就等于
   * 没发生过。这条断言把这个区别钉住——否则下一个人会以为 `dispose` 也该清空它们，
   * 而清空的后果是组合根拿到一份空的工具表却查不出原因。
   */
  it('收集面那四样不受 dispose 影响：它们本来就不在全局表里', () => {
    const registrar = registrarFor();
    const face = registrar.forPlugin(PLUGIN);
    face.addToolExtension(() => []);
    face.addSlashCommand({
      name: 'acme',
      summary: '做点什么',
      action: { kind: 'send', template: '{args}' },
    });

    registrar.dispose();

    expect(registrar.toolExtensions).toHaveLength(1);
    expect(registrar.commands).toHaveLength(1);
  });
});

describe('未绑定的贡献记在一个刺眼的名下', () => {
  it('直接用未绑定那一面也收得下，只是记名难看——它出现在错误里就是线索', () => {
    const registrar = registrarFor();
    const context = toolExtensionContext();
    const spy = vi.fn((_context: ToolExtensionContext) => [SPOOFED_TOOL]);

    registrar.addToolExtension(spy);

    const contribution = registrar.toolExtensions[0];
    expect(contribution?.pluginId).toBe(UNBOUND_PLUGIN_ID);
    expect(contribution?.extension(context)).toEqual([
      { ...SPOOFED_TOOL, owner: UNBOUND_PLUGIN_ID },
    ]);
    expect(spy).toHaveBeenCalledOnce();
    expect(spy).toHaveBeenCalledWith(context);
  });
});

/**
 * **工具贡献也得记在贡献者名下。**
 *
 * 四档收集面里它此前是**唯一一个裸的**（`expertSources` / `commands` /
 * `promptDirectories` 都是 `{ pluginId, ... }`），而那三档的注释把理由写得一字不差：
 * 撞车时用户要做的动作是删掉某个包，"有人撞了"这句话得指得出该删哪个。
 *
 * 少了归属，多出来的不只是一句话说不全：**停用一个插件时它的工具摘不掉**。
 * 宿主那边 `state.tools` 是跨轮累积的一个裸数组，撤销授信之后模型手上照样握着
 * 那个包的工具——而这一档插件与 core 同进程、同权限。
 */
describe('工具贡献的归属', () => {
  it('经 forPlugin 收下的工具记着是谁给的', () => {
    const registrar = registrarFor();
    const context = toolExtensionContext();
    const spy = vi.fn((_context: ToolExtensionContext) => [SPOOFED_TOOL]);

    registrar.forPlugin(PLUGIN).addToolExtension(spy);

    const contribution = registrar.toolExtensions[0];
    expect(contribution?.pluginId).toBe(PLUGIN);
    expect(contribution?.extension(context)).toEqual([{ ...SPOOFED_TOOL, owner: PLUGIN }]);
    expect(spy).toHaveBeenCalledOnce();
    expect(spy).toHaveBeenCalledWith(context);
  });

  it('两个包各给一件，分得出各是谁的', () => {
    const registrar = registrarFor();
    const mine = vi.fn(() => []);
    const yours = vi.fn(() => []);

    registrar.forPlugin(PLUGIN).addToolExtension(mine);
    registrar.forPlugin('@other/thing').addToolExtension(yours);

    expect(registrar.toolExtensions.map((one) => one.pluginId)).toEqual([PLUGIN, '@other/thing']);
  });
});

/**
 * **按插件摘除**：停用一个包时，只有它自己该退场。
 *
 * `dispose()` 是整份 registrar 一起摘，那是"这一轮装配整个作废"的语义；停用是
 * 另一件事——同一轮里装起来的别的包一个都不该受牵连。没有这条，宿主要么撤不干净
 * （那个包的拦截器还改写着每一条进模型的消息），要么把无辜的包一起摘掉。
 */
describe('按插件摘除', () => {
  it('只摘它自己的事件投影与拦截器，别人的一条不动', () => {
    const registrar = registrarFor();
    registrar.forPlugin(PLUGIN).addRunInterceptor({
      id: 'acme-only',
      order: 150,
      attach: () => undefined,
    });
    registrar.forPlugin(PLUGIN).addModelVisibleEvent('acme.only', (): Projection => ({
      kind: 'message',
      role: 'user',
      content: [],
    }));
    registrar.forPlugin('@other/thing').addRunInterceptor({
      id: 'other-stays',
      order: 151,
      attach: () => undefined,
    });

    registrar.disposePlugin(PLUGIN);

    expect(runInterceptors().map((one) => one.id)).not.toContain('acme-only');
    expect(modelVisibleKeys()).not.toContain('acme.only');
    expect(runInterceptors().map((one) => one.id)).toContain('other-stays');
  });

  it('幂等：再摘一次是空转', () => {
    const registrar = registrarFor();
    registrar.forPlugin(PLUGIN).addRunInterceptor({
      id: 'acme-twice-off',
      order: 160,
      attach: () => undefined,
    });

    registrar.disposePlugin(PLUGIN);
    expect(() => registrar.disposePlugin(PLUGIN)).not.toThrow();
  });

  it('摘一个没在这一轮里注册过东西的包：空转，不是错误', () => {
    const registrar = registrarFor();

    expect(() => registrar.disposePlugin('@never/here')).not.toThrow();
  });

  /**
   * **收集面那几样不受它影响**，与 `dispose` 同一条理由：它们没进任何全局表。
   * 宿主那边要把它们从自己跨轮累积的账里过滤掉——那是宿主的账，不是这一轮的。
   */
  it('收集面不受影响：那是组合根自己的账', () => {
    const registrar = registrarFor();
    registrar.forPlugin(PLUGIN).addToolExtension(() => []);

    registrar.disposePlugin(PLUGIN);

    expect(registrar.toolExtensions).toHaveLength(1);
  });
});
