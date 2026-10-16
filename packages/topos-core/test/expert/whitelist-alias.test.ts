/**
 * 白名单别名：一件工具代表一组能力时，白名单里写那组能力各自的名字也要点得到它。
 *
 * 判据只有两条：
 *  - 别名能点到，且同一件工具只出现一次（多条别名点到同一件不得重复）；
 *  - 别名**不进工具表的名字**，只进白名单可点的名字集合。
 */
import { describe, expect, it } from 'vitest';

import { instantiateExpertTools, whitelistToolNamesOf } from '@/expert/resolve';
import type { Tool } from '@/tools/types';

function tool(name: string, whitelistAliases?: readonly string[]): Tool {
  return {
    name,
    description: name,
    inputSchema: { type: 'object', properties: {} },
    ...(whitelistAliases === undefined ? {} : { whitelistAliases }),
    execute: () => Promise.resolve({ ok: true, output: '' }),
  };
}

describe('专家白名单别名', () => {
  const gateway = tool('gateway_remote', ['remote__alpha', 'remote__beta']);
  const pool = [tool('Read'), gateway, tool('Glob')];

  it('白名单点到别名时实例化出代表它的那件工具，且只出现一次', () => {
    const picked = instantiateExpertTools(
      { toolNames: ['remote__alpha', 'Read', 'remote__beta'] },
      pool,
    );

    expect(picked).toEqual([gateway, pool[0]]);
  });

  it('真名优先于别名：另一件工具的别名撞上真名时点到的是真名那件', () => {
    const impostor = tool('shadow', ['Read']);
    const picked = instantiateExpertTools({ toolNames: ['Read'] }, [impostor, ...pool]);

    expect(picked).toEqual([pool[0]]);
  });

  it('白名单可点的名字集合含真名与别名，去重且不改真名', () => {
    expect(whitelistToolNamesOf(pool)).toEqual([
      'Read',
      'gateway_remote',
      'remote__alpha',
      'remote__beta',
      'Glob',
    ]);
    expect(pool.map((one) => one.name)).toEqual(['Read', 'gateway_remote', 'Glob']);
  });
});
