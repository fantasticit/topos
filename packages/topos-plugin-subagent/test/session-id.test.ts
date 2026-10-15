/**
 * 子代理会话标识：**格式本身**，它与 manifest 登记的一致性，以及 `./session-id` 这个窄入口凭什么是窄的。
 *
 * 字面量 `sess-7--sub-sa-3` 是**刻意写死的回归基线**：标识格式改为委托平台的
 * `derivedSessionIdOf` 之后，盘上已有的子代理日志必须仍按原标识找得到（design §23.10）。
 *
 * 窄入口那半条：`@topos/app` 跑在 webview 里，它引这个入口是为了算出"这个子代理的日志叫什么"。
 * 一旦 `src/session-id.ts` 多引一条边，模块图就可能把整个运行时拖进浏览器包，而失败形态是白屏、
 * 不是编译错误。所以判据落在"这份文件引了什么"上：只许 `@topos/core/protocol`。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  childSessionIdOf,
  isChildSessionId,
  SUBAGENT_PLUGIN_ID,
  SUBAGENT_SESSION_MARK,
} from '@/session-id';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('子代理会话标识的格式', () => {
  it('从父会话与子代理标识派生，且反过来认得出来', () => {
    const derived = childSessionIdOf('sess-7', 'sa-3');

    expect(derived).toBe('sess-7--sub-sa-3');
    expect(isChildSessionId(derived)).toBe(true);
  });

  it('长得像但两侧不全的普通会话不算派生会话', () => {
    expect([
      isChildSessionId('my-subway-notes'),
      isChildSessionId('--sub-sa-3'),
      isChildSessionId('sess-7--sub-'),
    ]).toEqual([false, false, false]);
  });

  it('派生一层之后还能再派一层，标识不互相吞掉', () => {
    const grandchild = childSessionIdOf(childSessionIdOf('sess-7', 'sa-3'), 'sa-9');

    expect(grandchild).toBe('sess-7--sub-sa-3--sub-sa-9');
  });

  it('两层 uuid 嵌套仍在会话标识的长度上限之内', () => {
    const uuid = '005b08c8-5f7e-4bf5-926e-fcb4f3a1c2d0';

    expect(childSessionIdOf(childSessionIdOf(uuid, uuid), uuid)).toHaveLength(120);
  });
});

describe('记号与 manifest 登记一致', () => {
  it('package.json 登记的就是这个记号，且声明为作证型', () => {
    const manifest = JSON.parse(readFileSync(path.join(here, '../package.json'), 'utf8')) as {
      readonly name: string;
      readonly toposPlugin: {
        readonly declares: { readonly derivedSessions?: readonly unknown[] };
      };
    };

    expect({
      id: manifest.name,
      derivedSessions: manifest.toposPlugin.declares.derivedSessions,
    }).toEqual({
      id: SUBAGENT_PLUGIN_ID,
      derivedSessions: [{ mark: SUBAGENT_SESSION_MARK, attested: true }],
    });
  });
});

describe('窄入口只引浏览器安全的协议入口', () => {
  it('session-id.ts 只 import @topos/core/protocol', () => {
    const source = readFileSync(path.join(here, '../src/session-id.ts'), 'utf8');
    const specifiers = [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
      (match) => match[1] ?? '',
    );

    expect(specifiers).toEqual(['@topos/core/protocol']);
  });
});
