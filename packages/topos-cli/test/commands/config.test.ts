/**
 * `TOPOS_MODEL_FILL_USAGE`（tasks 7.1 实测暴露出来的那条）。
 *
 * 起因是接真端点的第一次调用：`@topos/core` 要求用量四项俱全，缺一项即
 * `MODEL_USAGE_MISSING`（这条规矩是对的——三项对齐、一项归零的账单最难查），
 * 而实测那个端点根本不回传缓存写入量。于是一次**模型都已经答完**的运行，
 * 死在了记账上。
 *
 * core 早就留好了声明位（`normalizeTransportUsage` 的 `fill`），缺的是
 * **谁来发这句话**。命令行是宿主，声明位就落在这个环境变量上。
 *
 * 因此本文件守的是两件事：**缺省仍然不补零**，以及**认不出来的字段不许被静默吞掉**。
 */
import { describe, expect, it } from 'vitest';

import { ENV_KEYS, FILL_USAGE_SHORTHAND, readConfig } from '@/commands/config.js';

describe('缺省不补零', () => {
  it('沙箱缺省保持完全访问，审批层负责标准模式下的精确命令询问', () => {
    expect(readConfig({}).sandboxMode).toBe('danger-full-access');
  });

  it('没设这个变量时补零清单是空的——不声明就不补，缺项照常报错', () => {
    expect(readConfig({}).fillUsage).toEqual([]);
  });

  it('设成空串、或只有逗号与空格，同样是空清单', () => {
    expect(readConfig({ [ENV_KEYS.fillUsage]: '  ' }).fillUsage).toEqual([]);
    expect(readConfig({ [ENV_KEYS.fillUsage]: ' , , ' }).fillUsage).toEqual([]);
  });
});

describe('声明哪几项由部署方说了算', () => {
  it('逐个字段点名', () => {
    expect(readConfig({ [ENV_KEYS.fillUsage]: 'cacheWriteTokens' }).fillUsage).toEqual([
      'cacheWriteTokens',
    ]);
  });

  it('简写 cache 等于缓存两项——实测缺的就是这一档', () => {
    expect(readConfig({ [ENV_KEYS.fillUsage]: FILL_USAGE_SHORTHAND }).fillUsage).toEqual([
      'cacheReadTokens',
      'cacheWriteTokens',
    ]);
  });

  it('简写与点名混着写不会重复：补零清单里同一项只该出现一次', () => {
    expect(
      readConfig({ [ENV_KEYS.fillUsage]: `${FILL_USAGE_SHORTHAND}, cacheReadTokens` }).fillUsage,
    ).toEqual(['cacheReadTokens', 'cacheWriteTokens']);
  });

  it('两侧空白照收——环境变量里带个空格是常态，不该因此少补一项', () => {
    expect(
      readConfig({ [ENV_KEYS.fillUsage]: ' cacheReadTokens , cacheWriteTokens ' }).fillUsage,
    ).toEqual(['cacheReadTokens', 'cacheWriteTokens']);
  });
});

describe('认不出来的字段不许被静默吞掉', () => {
  it('拼错的字段名被点名，且**不算进补零清单**', () => {
    const config = readConfig({ [ENV_KEYS.fillUsage]: 'cacheWriteToken, inputTokens' });

    expect([...config.unknownFillUsage]).toEqual(['cacheWriteToken']);
    expect([...config.fillUsage]).toEqual(['inputTokens']);
  });

  it('全拼错时补零清单是空的——"我以为我声明了"正是最该报出来的那种错', () => {
    const config = readConfig({ [ENV_KEYS.fillUsage]: 'cache_read, CACHE' });

    expect([...config.unknownFillUsage]).toEqual(['cache_read', 'CACHE']);
    expect(config.fillUsage).toEqual([]);
  });

  it('全对时没有任何抱怨', () => {
    expect(readConfig({ [ENV_KEYS.fillUsage]: FILL_USAGE_SHORTHAND }).unknownFillUsage).toEqual([]);
  });
});
