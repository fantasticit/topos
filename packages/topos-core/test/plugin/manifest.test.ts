/**
 * 插件清单的解析与加载前审计（tasks 3.1 ~ 3.5）。
 *
 * 本文件钉住的核心不是「能读出几个字段」，而是**读不出来时会怎样**：
 * 一份坏掉的清单若静默退化成「没有能力声明」，得到的就是一个不声明任何限制的
 * 插件——而"清单驱动"这套设计的全部意义正是防这件事。因此每一种损坏都必须落到
 * 一个带正确 code 的 `PluginError` 上，一个都不许放过。
 *
 * 另外两条同等重要：
 *
 *  1. **审计不加载代码。** 清单是静态声明，因此"它要什么"在它跑起来之前就答得出。
 *     这条的反证在 `node-plugin-source.test.ts`（那里能真的放一个会炸的入口文件）。
 *  2. **策略与声明同源。** `PluginPolicy` 是从 `capabilities` **推**出来的，
 *     清单里根本写不出第二份策略配置——两份配置必然漂移，且漂移方向永远是更松。
 */
import { describe, expect, it } from 'vitest';

import {
  PLUGIN_MANIFEST_FIELD,
  auditPluginManifest,
  parsePluginManifest,
  pluginPolicyOf,
  shouldActivatePlugin,
} from '@/plugin/manifest';
import {
  PLUGIN_ACTIVATIONS,
  PLUGIN_CAPABILITIES,
  PLUGIN_CONTRIBUTIONS,
  PluginError,
  type PluginErrorCode,
} from '@/plugin/types';

/** 取回抛出的 `PluginError` 本身——只断言"抛了"会漏掉 code 与 known 两处契约。 */
function caught(run: () => unknown): PluginError {
  try {
    run();
  } catch (error) {
    if (error instanceof PluginError) {
      return error;
    }
    throw error;
  }
  throw new Error('期望抛出 PluginError，但调用正常返回了——静默退化正是本文件要防的事');
}

const DECLARATION = {
  name: 'SQL 工具集',
  description: '对只读副本执行查询',
  capabilities: ['network', 'ask-user'],
  contributions: ['tools'],
  activation: ['onToolCall'],
  entry: 'dist/plugin.js',
  // 贡献工具就得把工具写在清单里：宿主要在不跑它的前提下建出工具表（`parseTools`）。
  tools: [
    {
      name: 'sql_query',
      description: '对只读副本执行查询',
      inputSchema: { type: 'object', properties: { sql: { type: 'string' } } },
    },
  ],
};

/** 一份完整的包描述。`overrides` 只覆盖 `topos` 字段之外的顶层字段。 */
function packageText(
  declaration: unknown = DECLARATION,
  overrides: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    name: 'acme-topos-sql',
    version: '1.2.0',
    [PLUGIN_MANIFEST_FIELD]: declaration,
    ...overrides,
  });
}

/** 只改声明里的一项，其余保持合法——损坏用例必须一次只坏一个地方。 */
function withDeclaration(patch: Record<string, unknown>): string {
  return packageText({ ...DECLARATION, ...patch });
}

/** 删掉声明里的某个字段（`undefined` 会被 JSON.stringify 丢掉，但显式删更直白）。 */
function withoutField(field: string): string {
  const declaration: Record<string, unknown> = { ...DECLARATION };
  delete declaration[field];
  return packageText(declaration);
}

describe('清单静态声明解析（3.1）', () => {
  it('贡献点、能力、激活事件都解析成结构化集合', () => {
    const manifest = parsePluginManifest(packageText());

    // 身份与版本来自 npm 字段：包名即插件 id，装包与装插件是同一件事。
    expect(manifest.id).toBe('acme-topos-sql');
    expect(manifest.version).toBe('1.2.0');
    expect(manifest.name).toBe('SQL 工具集');
    expect(manifest.description).toBe('对只读副本执行查询');
    expect(manifest.capabilities).toEqual(['network', 'ask-user']);
    expect(manifest.contributions).toEqual(['tools']);
    expect(manifest.activation).toEqual(['onToolCall']);
    expect(manifest.entry).toBe('dist/plugin.js');
  });

  it('重复声明去重后保持声明顺序', () => {
    const manifest = parsePluginManifest(
      withDeclaration({ capabilities: ['network', 'ask-user', 'network'] }),
    );

    expect(manifest.capabilities).toEqual(['network', 'ask-user']);
  });

  it('空能力表是合法的——只贡献提示词分节的插件什么都不需要', () => {
    const manifest = parsePluginManifest(
      // `tools` 也要一起去掉：写了工具表却不声明贡献，清单就自相矛盾（`parseTools`）。
      withDeclaration({ capabilities: [], contributions: ['prompt-sections'], tools: undefined }),
    );

    expect(manifest.capabilities).toEqual([]);
  });
});

describe('未加载代码即可审计（3.2）', () => {
  it('装一个从没运行过的插件，就能列出它声明的全部能力交给审批', () => {
    const audit = auditPluginManifest(
      withDeclaration({
        capabilities: ['workspace-read', 'workspace-write', 'network', 'subprocess', 'ask-user'],
      }),
    );

    // 审批界面上要给人看的三样：这是谁、它要什么、它因此会在什么限制下跑。
    expect(audit.manifest.id).toBe('acme-topos-sql');
    expect(audit.manifest.description).toBe('对只读副本执行查询');
    expect(audit.manifest.capabilities).toEqual([...PLUGIN_CAPABILITIES]);
    expect(audit.policy).toEqual({
      mode: 'workspace-write',
      network: true,
      subprocess: true,
      askUser: true,
    });
  });

  it('入口文件根本不存在也审计得出来——`entry` 在这一步只是一行声明', () => {
    const audit = auditPluginManifest(withDeclaration({ entry: 'dist/never-built.js' }));

    expect(audit.manifest.entry).toBe('dist/never-built.js');
    expect(audit.policy.network).toBe(true);
  });
});

describe('清单损坏一律显式报错（3.3）', () => {
  /** 每一行都是一种真实会发生的损坏，逐项列举而不是抽样。 */
  const broken: { readonly why: string; readonly text: string; readonly code: PluginErrorCode }[] =
    [
      { why: '不是合法 JSON', text: '{ "name": ', code: 'manifest-invalid' },
      { why: '顶层是数组', text: '[]', code: 'manifest-invalid' },
      { why: '顶层是字符串', text: '"acme"', code: 'manifest-invalid' },
      { why: '顶层是 null', text: 'null', code: 'manifest-invalid' },
      {
        why: '整个声明字段缺席（一个没有清单的包不是插件）',
        text: JSON.stringify({ name: 'acme-topos-sql', version: '1.0.0' }),
        code: 'manifest-invalid',
      },
      { why: '声明字段不是对象', text: packageText('yes'), code: 'manifest-invalid' },
      { why: '声明字段是数组', text: packageText([]), code: 'manifest-invalid' },
      {
        why: '缺包名（插件 id 无处可来）',
        text: packageText(DECLARATION, { name: 1 }),
        code: 'manifest-invalid',
      },
      { why: '缺版本', text: packageText(DECLARATION, { version: '' }), code: 'manifest-invalid' },
      { why: '缺展示名', text: withoutField('name'), code: 'manifest-invalid' },
      {
        why: '缺描述（审批时用户读的就是它）',
        text: withoutField('description'),
        code: 'manifest-invalid',
      },
      { why: '缺能力字段', text: withoutField('capabilities'), code: 'manifest-invalid' },
      { why: '缺贡献点字段', text: withoutField('contributions'), code: 'manifest-invalid' },
      { why: '缺激活事件字段', text: withoutField('activation'), code: 'manifest-invalid' },
      { why: '缺入口', text: withoutField('entry'), code: 'manifest-invalid' },
      {
        why: '能力不是数组',
        text: withDeclaration({ capabilities: 'network' }),
        code: 'manifest-invalid',
      },
      {
        why: '能力表里混了非字符串',
        text: withDeclaration({ capabilities: ['network', 3] }),
        code: 'manifest-invalid',
      },
      {
        why: '贡献点为空表（什么都不贡献的插件是写错了）',
        text: withDeclaration({ contributions: [] }),
        code: 'manifest-invalid',
      },
      {
        why: '激活事件为空表（永远拉不起来的插件是写错了）',
        text: withDeclaration({ activation: [] }),
        code: 'manifest-invalid',
      },
      {
        why: '未知能力名',
        text: withDeclaration({ capabilities: ['netwrok'] }),
        code: 'manifest-unknown-capability',
      },
      {
        why: '未知贡献点',
        text: withDeclaration({ contributions: ['tool'] }),
        code: 'manifest-unknown-capability',
      },
      {
        why: '未知激活事件',
        text: withDeclaration({ activation: ['onLaunch'] }),
        code: 'manifest-unknown-capability',
      },
      {
        why: '入口是绝对路径',
        text: withDeclaration({ entry: '/bin/sh' }),
        code: 'manifest-invalid',
      },
      {
        why: '入口逃出包根',
        text: withDeclaration({ entry: '../../etc/passwd' }),
        code: 'manifest-invalid',
      },
      {
        why: '入口是 Windows 绝对路径',
        text: withDeclaration({ entry: 'C:\\Windows\\system32\\cmd.exe' }),
        code: 'manifest-invalid',
      },
      { why: '入口是空串', text: withDeclaration({ entry: '   ' }), code: 'manifest-invalid' },
    ];

  for (const { why, text, code } of broken) {
    it(`${why} → ${code}`, () => {
      expect(caught(() => parsePluginManifest(text)).code).toBe(code);
    });
  }

  it('缺能力字段不等于「不需要任何能力」——必须显式写成空表', () => {
    // 这条是本文件最重要的一条：漏写与"我声明我什么都不要"必须分得开，
    // 否则一份被截断的 package.json 会看起来像一个规规矩矩的零权限插件。
    expect(caught(() => parsePluginManifest(withoutField('capabilities'))).code).toBe(
      'manifest-invalid',
    );
    expect(parsePluginManifest(withDeclaration({ capabilities: [] })).capabilities).toEqual([]);
  });

  it('损坏的清单不会退化成一份"零能力"的清单', () => {
    // 反向钉死：解析失败时不许有任何返回值路径。
    for (const { text } of broken) {
      expect(() => parsePluginManifest(text)).toThrow(PluginError);
    }
  });
});

describe('拼错时说得出认识哪几个（PluginError.known）', () => {
  it('未知能力名列出全部认识的能力', () => {
    const error = caught(() => parsePluginManifest(withDeclaration({ capabilities: ['netwrok'] })));

    expect(error.known).toEqual([...PLUGIN_CAPABILITIES]);
    expect(error.message).toContain('netwrok');
  });

  it('未知贡献点列出全部认识的贡献点', () => {
    expect(
      caught(() => parsePluginManifest(withDeclaration({ contributions: ['tool'] }))).known,
    ).toEqual([...PLUGIN_CONTRIBUTIONS]);
  });

  it('未知激活事件列出全部认识的激活事件', () => {
    expect(
      caught(() => parsePluginManifest(withDeclaration({ activation: ['onLaunch'] }))).known,
    ).toEqual([...PLUGIN_ACTIVATIONS]);
  });
});

describe('能力声明即沙箱策略（3.4）', () => {
  const policyOf = (capabilities: readonly string[]) =>
    pluginPolicyOf(parsePluginManifest(withDeclaration({ capabilities })));

  it('没声明网络的插件，推出来的策略里网络就是关的', () => {
    expect(policyOf(['workspace-read']).network).toBe(false);
    expect(policyOf(['network']).network).toBe(true);
  });

  it('没声明写工作区的插件，推出来的模式就是只读', () => {
    expect(policyOf([]).mode).toBe('read-only');
    expect(policyOf(['workspace-read']).mode).toBe('read-only');
    expect(policyOf(['workspace-write']).mode).toBe('workspace-write');
  });

  it('起子进程与向用户提问同样逐条对应', () => {
    expect(policyOf([]).subprocess).toBe(false);
    expect(policyOf([]).askUser).toBe(false);
    expect(policyOf(['subprocess']).subprocess).toBe(true);
    expect(policyOf(['ask-user']).askUser).toBe(true);
  });

  it('一个能力都不声明 → 策略的每一档都在最紧的一侧', () => {
    expect(policyOf([])).toEqual({
      mode: 'read-only',
      network: false,
      subprocess: false,
      askUser: false,
    });
  });

  it('清单里写不出第二份策略配置——写了就是清单损坏，不是被忽略', () => {
    // 两份配置必然漂移，且漂移方向永远是更松。因此不给"写了但不生效"这条路：
    // 一个作者若以为自己在清单里开了网络，他必须立刻收到报错，而不是以为开了。
    expect(
      caught(() => parsePluginManifest(withDeclaration({ policy: { network: true } }))).code,
    ).toBe('manifest-invalid');
    expect(
      caught(() => parsePluginManifest(withDeclaration({ mode: 'workspace-write' }))).code,
    ).toBe('manifest-invalid');
  });
});

describe('清单里声明不出沙箱总开关', () => {
  it('把 danger-full-access 当能力写进去 → 未知能力，而不是一个不受限的插件', () => {
    const error = caught(() =>
      parsePluginManifest(withDeclaration({ capabilities: ['danger-full-access'] })),
    );

    expect(error.code).toBe('manifest-unknown-capability');
    expect(error.known).toEqual([...PLUGIN_CAPABILITIES]);
  });

  it('把认识的能力全声明一遍，模式仍然只是 workspace-write', () => {
    // 没有任何能力组合能把插件抬到不受限执行——那是部署级决定，不是数据能表达的。
    const policy = pluginPolicyOf(
      parsePluginManifest(withDeclaration({ capabilities: [...PLUGIN_CAPABILITIES] })),
    );

    expect(policy.mode).toBe('workspace-write');
  });
});

describe('激活事件判定（3.5）', () => {
  const manifest = parsePluginManifest(
    withDeclaration({ activation: ['onToolCall', 'onWorkflow'] }),
  );

  it('声明过的事件命中', () => {
    expect(shouldActivatePlugin(manifest, 'onToolCall')).toBe(true);
    expect(shouldActivatePlugin(manifest, 'onWorkflow')).toBe(true);
  });

  it('没声明的事件不命中——装了不等于起进程', () => {
    expect(shouldActivatePlugin(manifest, 'onStartup')).toBe(false);
    expect(shouldActivatePlugin(manifest, 'onExpert')).toBe(false);
  });

  it('是纯函数：同样的入参连问两次结论相同，且不改动清单', () => {
    const before = JSON.stringify(manifest);

    expect(shouldActivatePlugin(manifest, 'onStartup')).toBe(
      shouldActivatePlugin(manifest, 'onStartup'),
    );
    expect(JSON.stringify(manifest)).toBe(before);
  });
});
