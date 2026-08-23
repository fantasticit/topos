/**
 * D7 授信门禁的**判定层**：一份记录 + 一个摘要 → 这次该不该放行。
 *
 * 这里只测判定与账本本身，`loader.ts` 那一侧测的是"判定的结论有没有被执行"。
 * 分开的理由是它们能失效的方式不同：判定错是逻辑问题，执行错是顺序问题
 * （先 import 再问，等于顶层代码已经跑过了）。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  PLUGIN_TRUST_LEDGER_FILE,
  assertTrustLedgerProtected,
  parseTrustLedger,
  pluginTrustLedgerPath,
  pluginTrustVerdict,
  serializeTrustLedger,
  upsertTrustRecord,
  type PluginTrustRecord,
} from '@/plugin/trust';
import { PluginError } from '@/plugin/types';
import { createAgentHomeLayout } from '@/scope/home';

const HOME = path.resolve(path.sep, 'data', 'topos-home');
const layout = createAgentHomeLayout(HOME);

function record(id: string, digest: string): PluginTrustRecord {
  return {
    id,
    digest,
    approvedAt: 1_700_000_000_000,
    registers: {
      tools: ['acme_search'],
      events: [],
      // 结构化两档：往返用例要真的带上内容，空表证明不了「写得进、读得回」。
      interceptors: [{ id: 'acme-guard', order: 130 }],
      experts: ['pixel'],
      ui: ['ui/index.js'],
      prompts: [{ id: 'acme.guide', order: 58, when: 'plugin.acme' }],
      commands: ['acme'],
    },
  };
}

describe('授信判定：没批过就是没批过', () => {
  it('账本里没有这个插件时判为"从未确认过"——默认是拒绝，不是"先加载再问"', () => {
    const verdict = pluginTrustVerdict([record('other', 'sha256:aaa')], 'acme', 'sha256:bbb');

    expect(verdict).toEqual({ kind: 'unknown' });
  });

  it('摘要与当初批的那份不一致时判为"内容变了"，并带上当初批的摘要', () => {
    const verdict = pluginTrustVerdict([record('acme', 'sha256:aaa')], 'acme', 'sha256:bbb');

    expect(verdict).toEqual({ kind: 'changed', approvedDigest: 'sha256:aaa' });
  });

  it('摘要逐字对得上才判为已授信', () => {
    const verdict = pluginTrustVerdict([record('acme', 'sha256:aaa')], 'acme', 'sha256:aaa');

    expect(verdict).toEqual({ kind: 'trusted' });
  });

  it('重新确认之后旧摘要不再被信任——否则把内容改回去就是一条免确认的路', () => {
    const after = upsertTrustRecord([record('acme', 'sha256:old')], record('acme', 'sha256:new'));

    expect(pluginTrustVerdict(after, 'acme', 'sha256:old')).toEqual({
      kind: 'changed',
      approvedDigest: 'sha256:new',
    });
    expect(after.filter((one) => one.id === 'acme').length).toBe(1);
  });
});

describe('授信账本：落盘与回读', () => {
  it('写出去再读回来，摘要与批准时刻一字不差', () => {
    const records = [record('acme', 'sha256:aaa')];

    expect(parseTrustLedger(serializeTrustLedger(records))).toEqual(records);
  });

  /**
   * **写是整体 `JSON.stringify`，读是逐字段挑**——两边一分家，新加的档就成了
   * "写得进、读不回"：批过的插件下次启动显示成没声明过专家，而没有任何一处会报错。
   * 这条把两边绑在一起，钉的是 `parseRecord` 而不是 `serializeTrustLedger`。
   */
  it('registers 的每一档都读得回来：写得进读不回的字段等于账本在悄悄失忆', () => {
    const parsed = parseTrustLedger(serializeTrustLedger([record('acme', 'sha256:aaa')]));

    expect(parsed[0]?.registers.experts).toEqual(['pixel']);
    expect(parsed[0]?.registers.ui).toEqual(['ui/index.js']);
  });

  it('账本坏了不静默退化成空表——空表看起来只是"全部要重新确认"，而它掩盖了一次篡改', () => {
    expect(() => parseTrustLedger('{ 这不是 JSON')).toThrow(PluginError);
    expect(() => parseTrustLedger('{"version":1,"records":[{"id":"acme"}]}')).toThrow(PluginError);
  });

  it('版本对不上的账本一律拒绝：认不出的格式不能当成"没有记录"放过去', () => {
    expect(() => parseTrustLedger('{"version":99,"records":[]}')).toThrow(PluginError);
  });
});

describe('授信账本自己必须在保护区里', () => {
  it('缺省落点在运行时保护名单之内，构造期校验放行', () => {
    const ledger = pluginTrustLedgerPath(layout);

    expect(path.basename(ledger)).toBe(PLUGIN_TRUST_LEDGER_FILE);
    expect(() => assertTrustLedgerProtected(layout, ledger)).not.toThrow();
  });

  it('把账本挪到模型可写的地方，运行时当场拒绝——否则账本自己就是那个后门', () => {
    // `themes` 是今天唯一列举出来的可写根：模型写得进去的地方就不能放授信记录。
    const exposed = path.join(HOME, 'themes', PLUGIN_TRUST_LEDGER_FILE);

    expect(() => assertTrustLedgerProtected(layout, exposed)).toThrow(PluginError);
  });

  it('数据根之外的路径同样拒绝：保护名单只在数据根内生效，外面一个字都保不住', () => {
    expect(() =>
      assertTrustLedgerProtected(layout, path.resolve(path.sep, 'tmp', 'trust.json')),
    ).toThrow(PluginError);
  });
});
