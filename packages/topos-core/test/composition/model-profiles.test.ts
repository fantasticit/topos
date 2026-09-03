/**
 * **模型档案是用户层的资产，三端共读同一份。**
 *
 * 在此之前有两套：命令行是单个端点（环境变量 + `cli/config.json`），桌面端是多档案
 * （`models.json` 带 `currentId`）。同一台机器上配两遍、且配出来的东西**结构都不一样**，
 * 于是"我在桌面端配好的模型"在命令行里根本不存在。
 *
 * 统一到多档案那一份：单端点是它的退化形态（一个档案），反过来则丢掉了"有哪些可选"
 * 这件事——而那正是模型选择器要显示的东西。
 *
 * ## 密钥
 *
 * 密钥和档案存在同一份文档里（`DocStore` 建文件即 0600，不留 chmod 窗口）。
 * **列出去的那一份不许带密钥**：它会经 RPC 走到界面，带上就等于把密钥发给了每一个
 * 连上来的客户端。
 */
import { describe, expect, it } from 'vitest';

import {
  currentModelProfile,
  listModelProfiles,
  removeModelProfile,
  selectModelProfile,
  upsertModelProfile,
  type ModelProfile,
  type ModelProfileDoc,
} from '@/composition';

const EMPTY: ModelProfileDoc = { currentId: null, bindings: {}, profiles: [], secrets: {} };

const profile = (id: string, model = 'demo'): ModelProfile => ({
  id,
  displayName: id,
  baseUrl: 'http://127.0.0.1:9',
  model,
  fillUsage: [],
});

describe('档案的增改', () => {
  it('同 id 是替换而不是追加——不然一次改配置会留下两份互相矛盾的', () => {
    const once = upsertModelProfile(EMPTY, profile('p1', '旧'), 'k1');
    const twice = upsertModelProfile(once, profile('p1', '新'), undefined);

    expect(twice.profiles).toHaveLength(1);
    expect(twice.profiles[0]?.model).toBe('新');
    // 不给密钥就是"这次不改密钥"，不是"把密钥清空"——后者会让一次改名把端点打死。
    expect(twice.secrets.p1).toBe('k1');
  });

  it('删档案要连密钥一起删——留着的那份没有任何用途，只是泄漏面', () => {
    const doc = upsertModelProfile(EMPTY, profile('p1'), 'k1');

    const after = removeModelProfile(doc, 'p1');

    expect(after.profiles).toHaveLength(0);
    expect(Object.hasOwn(after.secrets, 'p1')).toBe(false);
  });

  it('删掉的正是当前那个，当前就得清空——留一个悬空的指针只会在下次运行时炸', () => {
    let doc = upsertModelProfile(EMPTY, profile('p1'), 'k1');
    doc = selectModelProfile(doc, 'p1') as ModelProfileDoc;

    const after = removeModelProfile(doc, 'p1');

    expect(after.currentId).toBeNull();
  });
});

describe('选中', () => {
  it('选一个不存在的返回 null——core 不替宿主决定这算不算错误', () => {
    expect(selectModelProfile(EMPTY, '没有这个')).toBeNull();
  });

  it('选中之后 current 给出档案与密钥', () => {
    let doc = upsertModelProfile(EMPTY, profile('p1'), 'k1');
    doc = selectModelProfile(doc, 'p1') as ModelProfileDoc;

    expect(currentModelProfile(doc)).toEqual({ profile: profile('p1'), apiKey: 'k1' });
  });

  it('没选过就是 null，不是随手挑一个——挑错端点的账单比报错贵得多', () => {
    const doc = upsertModelProfile(EMPTY, profile('p1'), 'k1');

    expect(currentModelProfile(doc)).toBeNull();
  });

  it('当前指向一个已经不在的档案时也是 null', () => {
    const doc: ModelProfileDoc = { ...EMPTY, currentId: '早就删了' };

    expect(currentModelProfile(doc)).toBeNull();
  });

  /**
   * **没配密钥的档案照样可用。**
   *
   * 本地端点（Ollama、LM Studio、vLLM 这些）压根不校验凭据，"必须有密钥"把它们
   * 整类挡在门外：用户配好地址与模型名，界面却一路报「尚未配置可用的模型」。
   *
   * 换来的代价说清楚：云端点忘填密钥时不再当场拦，而是由端点回一条鉴权失败。
   * 那条失败点名的是凭据，不会把人引向别处。
   */
  it('档案在但密钥没配也算可用——本地端点不要凭据', () => {
    let doc = upsertModelProfile(EMPTY, profile('p1'), undefined);
    doc = selectModelProfile(doc, 'p1') as ModelProfileDoc;

    expect(currentModelProfile(doc)).toEqual({ profile: profile('p1'), apiKey: '' });
  });

  it('存了空串的与压根没存的一样可用——两者在使用上是同一回事', () => {
    let doc = upsertModelProfile(EMPTY, profile('p1'), '');
    doc = selectModelProfile(doc, 'p1') as ModelProfileDoc;

    expect(currentModelProfile(doc)?.apiKey).toBe('');
  });
});

describe('列出去的那一份', () => {
  it('**不带密钥**，只说配没配——它会经 RPC 走到界面', () => {
    const doc = upsertModelProfile(EMPTY, profile('p1'), 'sk-绝密');

    const listed = listModelProfiles(doc);

    expect(JSON.stringify(listed)).not.toContain('sk-绝密');
    expect(listed[0]?.apiKeySet).toBe(true);
  });

  it('没配密钥的标成 false，不是省略——界面据它画"待配置"', () => {
    const doc = upsertModelProfile(EMPTY, profile('p1'), undefined);

    expect(listModelProfiles(doc)[0]?.apiKeySet).toBe(false);
  });

  it('空串密钥算没配——存了个空串和没存在使用上是同一回事', () => {
    const doc = upsertModelProfile(EMPTY, profile('p1'), '');

    expect(listModelProfiles(doc)[0]?.apiKeySet).toBe(false);
  });
});
