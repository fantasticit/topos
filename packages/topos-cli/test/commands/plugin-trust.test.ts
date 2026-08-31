/**
 * 命令行的**内核插件确认通道**：卡片上有什么、什么算同意。
 *
 * 这两件事各自都能独立地把门禁毁掉：卡片上少一样机器事实，用户就是在为一份
 * 他没看见的东西点头；把"回车"读成同意，则一次误按换来一份与 core 同权限、
 * 不受沙箱限制的三方代码。
 */
import { PassThrough } from 'node:stream';

import {
  CORE_ORDER_RANGE,
  SAFETY_SECTION_ORDER,
  KERNEL_REGISTER_KEYS,
  parseKernelPluginManifest,
} from '@topos/core';
import { describe, expect, it } from 'vitest';

import {
  createTerminalPluginTrust,
  isAffirmative,
  pluginTrustCard,
  PLUGIN_TRUST_CARD_KEYS,
} from '@/commands/plugin-trust.js';

const REQUEST = {
  id: '@acme/thing',
  root: '/data/home/plugins/acme-thing',
  digest: 'sha256:abc123',
  registers: {
    tools: ['acme_search'],
    events: ['acme.finding'],
    // 结构化两档：确认卡片要念得出座次，只念名字念不出"它插在哪"。
    interceptors: [{ id: 'bash-guard', order: 120 }],
    experts: ['pixel'],
    ui: ['ui/index.js'],
    prompts: [{ id: 'acme_thing.guide', order: 58, when: 'plugin.acme_thing' }],
    commands: ['acme'],
  },
};

function collectOutput(): { readonly stream: PassThrough; text(): string } {
  const stream = new PassThrough();
  const chunks: string[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
  return { stream, text: () => chunks.join('') };
}

describe('确认卡片：只有机器事实，且一样都不许少', () => {
  it('来源目录、内容摘要与它声明要注册的每一个名字都在卡片上', () => {
    const card = pluginTrustCard(REQUEST);

    for (const fact of [
      REQUEST.id,
      REQUEST.root,
      REQUEST.digest,
      'acme_search',
      'acme.finding',
      'bash-guard',
      // 专家与前端入口也要念出来：卡片上没有的东西，用户就没有批过。
      'pixel',
      'ui/index.js',
    ]) {
      expect(card).toContain(fact);
    }
  });

  it('内容变了的那一次要说破，并给出上次批的是哪一份', () => {
    const card = pluginTrustCard({ ...REQUEST, approvedDigest: 'sha256:old' });

    expect(card).toContain('sha256:old');
  });

  it('第一次见到它时不会凭空说出一个"上次批的摘要"', () => {
    expect(pluginTrustCard(REQUEST)).not.toContain('sha256:old');
  });

  /**
   * **声明的全集与卡片上念的那几档必须一字不差地对上。**
   *
   * 漏一档不报错、不影响加载，现象只有一个：用户批准的东西比他看到的多。
   * 这条数的是键的集合，因此加一档而忘了补标签当场红。
   */
  it('registers 的每一档都念给用户听：卡片上没有的东西，用户就没有批过', () => {
    expect(PLUGIN_TRUST_CARD_KEYS).toEqual([...KERNEL_REGISTER_KEYS]);
  });

  it('真实清单解析出的新增注册档全部出现在批准卡片中', () => {
    const registers = {
      ...Object.fromEntries(KERNEL_REGISTER_KEYS.map((key) => [key, [`probe_${key}`]])),
      interceptors: [{ id: 'probe-hook', order: 120 }],
      prompts: [{ id: 'acme_thing.guide', order: 58, when: 'plugin.acme_thing' }],
      ui: ['ui/index.js'],
    };
    const manifest = parseKernelPluginManifest(
      JSON.stringify({
        name: REQUEST.id,
        version: '1.0.0',
        toposKernel: { entry: 'index.js', registers },
      }),
    );
    const card = pluginTrustCard({ ...REQUEST, registers: manifest.registers });
    for (const key of KERNEL_REGISTER_KEYS.filter(
      (key) => !['interceptors', 'prompts', 'ui'].includes(key),
    )) {
      expect(card).toContain(`probe_${key}`);
    }
  });

  it('旧请求缺省新增可选注册档时仍能显示卡片', () => {
    expect(() => pluginTrustCard(REQUEST)).not.toThrow();
  });

  /**
   * **座次那句话的分界必须钉在 core 的 `SAFETY_SECTION_ORDER` 上，不是钉在 40 上。**
   *
   * 卡片上念的是相对位置（"排在安全约束之前 / 之后"），而用户要判断的正是"这段正文
   * 插不插得到安全约束前面"。分界值在这一侧抄成字面量的话，core 把安全约束节挪走的
   * 那天，这张卡片会平静地把"之后"念成"之前"——一次误判换来的是一份可以覆盖安全
   * 约束的三方提示词，而没有任何一处会报错。
   *
   * 断言不去数那个数字，也不去比对文案：它比的是**分界落在哪儿**——分界值两侧各取
   * 两个点，同侧的两张卡片必须一模一样，异侧的必须不一样。字面量一旦与 core 的常量
   * 分叉，这四个点里就有一对会站错边。
   */
  it('"之前 / 之后"的分界跟着 core 的安全约束节走，不是一个抄过来的数字', () => {
    const cardAt = (order: number): string =>
      pluginTrustCard({
        ...REQUEST,
        registers: {
          ...REQUEST.registers,
          prompts: [{ id: 'acme_thing.guide', order, when: 'plugin.acme_thing' }],
        },
      });

    // 异侧：分界值本身算"之前"，比它大一格算"之后"。
    expect(cardAt(SAFETY_SECTION_ORDER)).not.toBe(cardAt(SAFETY_SECTION_ORDER + 1));
    // 同侧：分界只有这一处，两端点必须与各自那一侧的邻居念同一句话。
    expect(cardAt(SAFETY_SECTION_ORDER)).toBe(cardAt(CORE_ORDER_RANGE.min));
    expect(cardAt(SAFETY_SECTION_ORDER + 1)).toBe(cardAt(CORE_ORDER_RANGE.max));
  });
});

describe('什么算同意：只有整词的 y / yes', () => {
  it.each([
    ['y', true],
    ['Y', true],
    ['yes', true],
    [' yes ', true],
    ['', false],
    ['n', false],
    ['yeah', false],
    ['yy', false],
    [undefined, false],
  ])('%s → %s', (answer, expected) => {
    expect(isAffirmative(answer as string | undefined)).toBe(expected);
  });
});

describe('终端通道：问一句、读一行', () => {
  it('用户敲 y 才返回同意，且卡片确实被打了出去', async () => {
    const input = new PassThrough();
    const output = collectOutput();
    const channel = createTerminalPluginTrust({ input, output: output.stream });
    input.write('y\n');

    const answered = await channel.confirm(REQUEST);
    channel.close();

    expect(answered).toBe(true);
    expect(output.text()).toContain(REQUEST.digest);
  });

  it('敲了别的字就是不同意——默认是拒绝，不是"没说就是行"', async () => {
    const input = new PassThrough();
    const output = collectOutput();
    const channel = createTerminalPluginTrust({ input, output: output.stream });
    input.write('\n');

    const answered = await channel.confirm(REQUEST);
    channel.close();

    expect(answered).toBe(false);
  });

  it('输入端直接结束（管道、没人在）同样是不同意', async () => {
    const input = new PassThrough();
    const output = collectOutput();
    const channel = createTerminalPluginTrust({ input, output: output.stream });
    input.end();

    const answered = await channel.confirm(REQUEST);
    channel.close();

    expect(answered).toBe(false);
  });

  it('一个插件都没问的时候不去碰标准输入：接口是懒建的', () => {
    let listened = false;
    const input = new PassThrough();
    input.on('newListener', () => {
      listened = true;
    });

    const channel = createTerminalPluginTrust({ input, output: collectOutput().stream });
    channel.close();

    expect(listened).toBe(false);
  });
});
