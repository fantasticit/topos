/**
 * `agents/<name>.md` 的解析（`topos-expert-market` D3.5 ①）。
 *
 * 本文件钉住的核心不是「能读出三项」，而是**读不出来时会怎样**——与
 * `parseExpertConfig` / `parseTeamConfig` 同一条纪律：静默的形态在提示词这一层
 * 尤其贵，因为它的现象是「这个专家有时候像它、有时候不像」，而没有任何一处会报错。
 *
 * 两条闭集的判据分别钉在两处：
 *
 *  - **闭集本身逐字钉住**（最后一条用例）：加一个键必须是一次显式改动。
 *  - **闭集里认得、但本层不产出的那四个键**（`maxTurns` / `color` / `emoji` / `vibe`）
 *    有各自的用例，钉的是"它们不长出字段"——长出来就意味着有第二个真相源。
 */
import { describe, expect, it } from 'vitest';

import {
  AGENT_FRONTMATTER_KEYS,
  parseAgentDefinition,
  personaOverrideOf,
} from '@/expert/agent-file';
import { ExpertError } from '@/expert/types';

const SOURCE = '/experts/ui-designer/agents/ui-designer.md';

/** 与 `third/experts/ui-designer/agents/ui-designer.md` 同形：六个键全在。 */
const FULL = [
  '---',
  'name: ui-designer',
  'description: 界面设计专家，做设计系统与组件库',
  'maxTurns: 200',
  'color: purple',
  'emoji: 🎨',
  'vibe: 让界面好看、一致、可访问。',
  'tools: Read, Bash, connect_cloud_service',
  '---',
  '',
  '# UI Designer',
  '',
  '你是 UI Designer，只做界面，不碰构建脚本。',
  '',
  '## 你的纪律',
  '',
  '- 先定 token 再画组件',
  '',
].join('\n');

/** 取回抛出的 `ExpertError` 本身——只断言"抛了"会漏掉 code 这处契约。 */
function caught(run: () => unknown): ExpertError {
  try {
    run();
  } catch (error) {
    if (error instanceof ExpertError) {
      return error;
    }
    throw error;
  }
  throw new Error('期望抛出 ExpertError，但调用正常返回了——静默退化正是本文件要防的事');
}

describe('agent 定义的解析', () => {
  it('名字、描述与正文都读得出来，正文的段落结构原样保留', () => {
    const definition = parseAgentDefinition(SOURCE, FULL);

    expect(definition.name).toBe('ui-designer');
    expect(definition.description).toBe('界面设计专家，做设计系统与组件库');
    expect(definition.source).toBe(SOURCE);
    expect(definition.body).toBe(
      [
        '# UI Designer',
        '',
        '你是 UI Designer，只做界面，不碰构建脚本。',
        '',
        '## 你的纪律',
        '',
        '- 先定 token 再画组件',
      ].join('\n'),
    );
  });

  it('展示面三键认得，但一个字段都不产出——展示面的真相源是专家配置那七栏', () => {
    // 收下它们只会造出第二个「这位专家什么颜色 / 什么头像 / 卡片上写什么」的答案，
    // 而那三个问题今天已经由 `ExpertConfig` 的展示面字段回答过一次。
    const definition = parseAgentDefinition(SOURCE, FULL);

    expect(Object.keys(definition).sort()).toEqual([
      'body',
      'description',
      'name',
      'source',
      'tools',
    ]);
  });

  it('maxTurns 认得但不产出——轮次预算是部署级决定，不是一份数据文件说了算的', () => {
    // 与 `ExpertConfig.mode` 拒收 `danger-full-access` 同构：一份可以来自第三方的
    // 文件若定得了「这次召唤能烧多少轮」，那这个上限就等于没有。
    const definition = parseAgentDefinition(SOURCE, FULL);

    expect('maxTurns' in definition).toBe(false);
  });

  it('读取 agent 声明的工具，并兼容逗号列表与 YAML 行内数组', () => {
    const comma = parseAgentDefinition(SOURCE, FULL);
    const array = parseAgentDefinition(
      '/a/b/minimal.md',
      '---\nname: minimal\ndescription: d\ntools: [Read, remote__finance__quote]\n---\n正文。\n',
    );

    expect(comma.tools).toEqual(['Read', 'Bash', 'connect_cloud_service']);
    expect(array.tools).toEqual(['Read', 'remote__finance__quote']);
  });

  it('六个键一个都不写、只写 name 与 description 也读得出来', () => {
    const definition = parseAgentDefinition(
      '/a/b/minimal.md',
      '---\nname: minimal\ndescription: d\n---\n正文。\n',
    );

    expect(definition.name).toBe('minimal');
    expect(definition.body).toBe('正文。');
  });

  it('正文里的 --- 分割线不会被当成 frontmatter 的结束', () => {
    const definition = parseAgentDefinition(
      '/a/b/x.md',
      '---\nname: x\ndescription: d\n---\n开头。\n\n---\n\n结尾。\n',
    );

    expect(definition.body).toBe('开头。\n\n---\n\n结尾。');
  });

  it('正文转成一份覆盖：id 恒为 persona，来源是这份文件，正文逐字带过去', () => {
    // **id 不许由调用方指定**：能指定就等于白名单之外又开了一条按名替换的路。
    const override = personaOverrideOf(parseAgentDefinition(SOURCE, FULL));

    expect(override.id).toBe('persona');
    expect(override.source).toBe(SOURCE);
    expect(override.body).toBe(parseAgentDefinition(SOURCE, FULL).body);
  });
});

describe('读不出来就抛，绝不给一个兜底的 agent', () => {
  /** 每一行都是一种真实会发生的损坏形态，逐项列举而不是抽样。 */
  const broken: { readonly why: string; readonly source: string; readonly text: string }[] = [
    { why: '没有 frontmatter', source: '/a/x.md', text: '# 标题\n正文。\n' },
    { why: 'frontmatter 没闭合', source: '/a/x.md', text: '---\nname: x\ndescription: d\n' },
    { why: '缺 name', source: '/a/x.md', text: '---\ndescription: d\n---\n正文。\n' },
    { why: '缺 description', source: '/a/x.md', text: '---\nname: x\n---\n正文。\n' },
    {
      why: 'description 写了键却空着',
      source: '/a/x.md',
      text: '---\nname: x\ndescription:\n---\n正文。\n',
    },
    { why: '正文为空', source: '/a/x.md', text: '---\nname: x\ndescription: d\n---\n\n' },
    {
      why: '文件名与 name 不一致（复制粘贴忘了改名）',
      source: '/a/writer.md',
      text: '---\nname: reviewer\ndescription: d\n---\n正文。\n',
    },
    {
      why: 'name 不是安全路径片段',
      source: '/a/x.md',
      text: '---\nname: ../../etc/passwd\ndescription: d\n---\n正文。\n',
    },
    {
      why: '同一个键写了两次',
      source: '/a/x.md',
      text: '---\nname: x\ndescription: d\ndescription: 另一份\n---\n正文。\n',
    },
    {
      why: 'frontmatter 里有解析不了的行（嵌套 YAML）',
      source: '/a/x.md',
      text: '---\nname: x\ndescription: d\n- 列表项\n---\n正文。\n',
    },
  ];

  it.each(broken)('$why → expert-invalid', ({ source, text }) => {
    expect(caught(() => parseAgentDefinition(source, text)).code).toBe('expert-invalid');
  });
});

describe('闭集之外的键当场抛', () => {
  it('拼错一个字（maxTurn）不当成新键放过，错误信息把闭集摆出来', () => {
    const error = caught(() =>
      parseAgentDefinition('/a/x.md', '---\nname: x\ndescription: d\nmaxTurn: 9\n---\n正文。\n'),
    );

    expect(error.code).toBe('expert-invalid');
    for (const key of AGENT_FRONTMATTER_KEYS) {
      expect(error.message).toContain(key);
    }
  });

  it('mode 等部署级字段仍一律拒收', () => {
    // 这两个键在别家的 agent 文件里真的出现过。收下它们（哪怕只是认得而不消费）
    // 就等于让一份 md 看起来声明得了工具面与沙箱模式，而实际上一条都不生效——
    // 这是所有静默里最贵的一种。
    for (const key of ['mode', 'temperature', 'displayName', 'profession']) {
      const text = `---\nname: x\ndescription: d\n${key}: v\n---\n正文。\n`;

      expect(caught(() => parseAgentDefinition('/a/x.md', text)).code).toBe('expert-invalid');
    }
  });

  it('闭集今天只有这七个键——加一个必须是一次显式改动', () => {
    expect([...AGENT_FRONTMATTER_KEYS]).toEqual([
      'name',
      'description',
      'maxTurns',
      'color',
      'emoji',
      'vibe',
      'tools',
    ]);
  });
});
