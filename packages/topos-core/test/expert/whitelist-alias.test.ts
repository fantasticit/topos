/**
 * 白名单别名：一件工具代表一组能力时，白名单里写那组能力各自的名字也要点得到它。
 *
 * 判据只有两条：
 *  - 别名能点到，且同一件工具只出现一次（多条别名点到同一件不得重复）；
 *  - 别名**不进工具表的名字**，只进白名单可点的名字集合。
 *
 * 外加收窄：工具声明了 `narrowTo` 时，只点到**一部分别名**的白名单拿到的是按那几个别名
 * 收窄过的一件；点到真名、或点到全部别名，拿到原件。
 */
import { describe, expect, it } from 'vitest';

import {
  instantiateExpertTools,
  resolveExpertConfig,
  whitelistToolNamesOf,
} from '@/expert/resolve';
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

/** 一件会收窄的工具：收窄结果的别名就是命中的那几个，并记下收窄时收到的入参。 */
function narrowable(name: string, aliases: readonly string[], calls: string[][]): Tool {
  return {
    ...tool(name, aliases),
    narrowTo(hit) {
      calls.push([...hit]);
      return narrowable(name, hit, calls);
    },
  };
}

describe('专家白名单别名收窄', () => {
  const aliases = ['remote__alpha', 'remote__beta', 'remote__gamma'];

  it('只点到一部分别名时拿到按命中集合收窄的那一件，命中顺序取白名单的声明', () => {
    const calls: string[][] = [];
    const picked = instantiateExpertTools(
      { toolNames: ['remote__gamma', 'Read', 'remote__alpha'] },
      [tool('Read'), narrowable('gateway_remote', aliases, calls)],
    );

    expect(calls).toEqual([['remote__gamma', 'remote__alpha']]);
    expect(picked.map((one) => [one.name, one.whitelistAliases])).toEqual([
      ['gateway_remote', ['remote__gamma', 'remote__alpha']],
      ['Read', undefined],
    ]);
  });

  it('点到真名时拿到原件，不收窄', () => {
    const calls: string[][] = [];
    const gateway = narrowable('gateway_remote', aliases, calls);
    const picked = instantiateExpertTools({ toolNames: ['remote__alpha', 'gateway_remote'] }, [
      gateway,
    ]);

    expect(picked).toEqual([gateway]);
    expect(calls).toEqual([]);
  });

  it('点到全部别名（通配展开后的形状）时拿到原件，不收窄', () => {
    const calls: string[][] = [];
    const gateway = narrowable('gateway_remote', aliases, calls);
    const picked = instantiateExpertTools({ toolNames: [...aliases].reverse() }, [gateway]);

    expect(picked).toEqual([gateway]);
    expect(calls).toEqual([]);
  });

  it('白名单写通配：解析展开成全部别名，拿到原件', () => {
    const calls: string[][] = [];
    const gateway = narrowable('gateway_remote', aliases, calls);
    const resolved = resolveExpertConfig(
      { name: 'wide', description: 'wide', tools: ['remote__*'] },
      whitelistToolNamesOf([gateway]),
    );

    expect(instantiateExpertTools(resolved, [gateway])).toEqual([gateway]);
    expect(calls).toEqual([]);
  });

  it('一个别名都没点到时拿不到它', () => {
    const calls: string[][] = [];
    const picked = instantiateExpertTools({ toolNames: ['Read'] }, [
      tool('Read'),
      narrowable('gateway_remote', aliases, calls),
    ]);

    expect(picked.map((one) => one.name)).toEqual(['Read']);
    expect(calls).toEqual([]);
  });
});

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
