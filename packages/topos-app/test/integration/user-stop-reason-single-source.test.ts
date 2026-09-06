/**
 * **「用户手动停止」这句话两边必须逐字相同。**
 *
 * 界面靠它判一次中止该不该说出口（`notice-fields.ts` 的 `interruptedFields`），
 * 宿主靠它标记用户按停那一种（`session-table.ts` 的 `USER_STOP_REASON`）。
 * 它经协议的 `interruptedBy` 传过来，在线上是一个**不透明字符串**——协议不解释它，
 * 也不该解释：那是部署方的词汇。
 *
 * 代价是两边各存一份。**改一个字，"该静默的说了话、该说话的静默了"**，而没有一处会
 * 报错：界面只会多出一块本不该有的告示，或者少掉一块本该有的。这条用例就是那处报错。
 *
 * 判据落在**两份字面量真的相等**上，而不是"界面里有这个常量"：后者在宿主那边改了字
 * 之后照样绿。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));

function literalOf(file: string, name: string): string {
  const source = readFileSync(path.resolve(here, file), 'utf8');
  const matched = new RegExp(`${name} = '([^']+)'`).exec(source);
  if (matched === null) {
    throw new Error(`${file} 里找不到 ${name} 的字面量`);
  }
  return matched[1] as string;
}

describe('用户按停这句话只有一个说法', () => {
  it('界面与宿主两边逐字相同', () => {
    const ui = literalOf(
      '../../src/features/conversation/model/transcript/notice-fields.ts',
      'USER_STOP_REASON',
    );
    const host = literalOf('../../../topos-host/src/session-table.ts', 'USER_STOP_REASON');

    expect(ui).toBe(host);
  });

  it('它不是空串——空串会让"没给原因"与"用户按停"合成一种', () => {
    expect(
      literalOf(
        '../../src/features/conversation/model/transcript/notice-fields.ts',
        'USER_STOP_REASON',
      ).trim(),
    ).not.toBe('');
  });
});
