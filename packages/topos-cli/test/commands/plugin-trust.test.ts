/**
 * 命令行的**内核插件确认通道**：卡片上有什么、什么算同意。
 *
 * 这两件事各自都能独立地把门禁毁掉：卡片上少一样机器事实，用户就是在为一份
 * 他没看见的东西点头；把"回车"读成同意，则一次误按换来一份与 core 同权限、
 * 不受沙箱限制的三方代码。
 */
import { PassThrough } from 'node:stream';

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
    interceptors: ['bash-guard'],
    experts: ['pixel'],
    ui: ['ui/index.js'],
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
    expect([...PLUGIN_TRUST_CARD_KEYS].sort()).toEqual(Object.keys(REQUEST.registers).sort());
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
