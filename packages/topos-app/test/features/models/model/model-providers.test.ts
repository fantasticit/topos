import { describe, expect, it } from 'vitest';

import {
  authOfProvider,
  baseUrlProblemOf,
  presetProviders,
  providerOf,
} from '@/features/models/model/model-providers.js';

describe('模型提供商预设', () => {
  it('预设登记可用于目录同步的标准端点', () => {
    expect(providerOf('ollama').baseUrl).toBe('http://127.0.0.1:11434/v1');
    expect(providerOf('openai').baseUrl).toBe('https://api.openai.com/v1');
  });

  it('自定义渠道不伪造端点', () => {
    expect(providerOf('custom').baseUrl).toBe('');
  });
});

/**
 * **地址不合法要在保存那一刻就拦住。**
 *
 * 保存按钮此前只判 `baseUrl === ''`，`profileDraftOf` 只 trim。于是
 * `api.example`、`127.0.0.1:1234`、`/v1` 这类非空但解析不了的写法一路存进配置，
 * 直到第一次真的发请求时才炸——而那时用户看到的是一条光秃秃的 `Invalid URL`。
 *
 * 实测就是这么现形的：用户配了一个自定义档案，界面上一条红色的 `Invalid URL`，
 * 而他无从知道该去改哪儿。传输层那一侧（`@topos/core` 的 `requireConfig`）已经补了
 * 同一道判定并点名字段，**但那是最后一道**：它拦住的是"已经存进去的坏配置"，
 * 而这一道拦的是"根本别存进去"。
 *
 * 两处判定不算漂移：它们的**出路不同**（这里禁用保存按钮，那里拒绝装配），
 * 而"什么算合法地址"这一句必须逐字相同——因此判据只有一条，取值来自同一个规则。
 */
describe('端点地址的合法性', () => {
  it('非空但解析不出来的一律不合法，且说的是"缺协议头"', () => {
    for (const bad of ['api.example', '127.0.0.1:1234', '/v1', 'http://', '://x', '   ']) {
      // 断真实内容而不是"有值"：用户要的是"少了协议头"，不是"地址不对"。
      expect(baseUrlProblemOf(bad), `${bad} 应当被判不合法`).toContain('协议头');
    }
  });

  it('协议不是 http(s) 的也不合法，且报得出是哪个协议', () => {
    // SDK 不会走这些协议，放过去只是把同一个失败推到第一次发请求那一刻。
    expect(baseUrlProblemOf('ftp://x/v1')).toContain('ftp:');
    expect(baseUrlProblemOf('file:///tmp/v1')).toContain('file:');
    expect(baseUrlProblemOf('ws://127.0.0.1/v1')).toContain('ws:');
  });

  it('正常地址照过——没有这条对照，上面两条在"什么都拒"时也成立', () => {
    for (const good of ['http://127.0.0.1:11434/v1', 'https://example.invalid/v1/']) {
      expect(baseUrlProblemOf(good), `${good} 应当合法`).toBeUndefined();
    }
  });

  it('说得出哪里不对，而不是只回一个真假', () => {
    expect(baseUrlProblemOf('api.example')).toContain('http');
  });
});

describe('提供商预设的扩展', () => {
  it('新增预设带固定地址，原有 id 不变', () => {
    const presets = presetProviders().map((provider) => provider.id);

    expect(presets).toEqual(
      expect.arrayContaining(['ollama', 'openai', 'deepseek', 'zhipu', 'moonshot']),
    );
    expect(presets).toEqual(
      expect.arrayContaining(['dashscope', 'volcengine', 'siliconflow', 'openrouter']),
    );
    expect(presets).not.toContain('custom');
  });

  it('本机服务无需密钥', () => {
    expect(authOfProvider('ollama')).toBe('none');
    expect(authOfProvider('openai')).toBe('bearer');
  });
});
