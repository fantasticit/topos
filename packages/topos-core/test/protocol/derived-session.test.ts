/**
 * 派生会话身份（G4 / U11）：格式、往返、伪造嵌套记号与归属。
 *
 * 判据全部落在**解析结果**上：生成出来的标识只要能被解析成另一组三段，就等于一个插件
 * 借格式冒充了另一种派生会话——那正是这份格式要挡的东西。
 */
import { describe, expect, it } from 'vitest';

import {
  derivedSessionIdOf,
  derivedSessionOwnersOf,
  isDerivedSessionId,
  parseDerivedSessionId,
} from '@/protocol/derived-session.js';

const UUID = '005b08c8-5f7e-4bf5-926e-fcb4f3a1c2d0';

describe('派生会话标识的格式', () => {
  it('父会话、记号、本地标识三段拼成，解析回同样三段', () => {
    const id = derivedSessionIdOf('s1', 'alpha', 'x-9');

    expect(id).toBe('s1--alpha-x-9');
    expect(parseDerivedSessionId(id)).toEqual({ parentId: 's1', mark: 'alpha', localId: 'x-9' });
  });

  it('派生之派生按最右一个记号切分，父会话本身仍可解析', () => {
    const child = derivedSessionIdOf(UUID, 'alpha', UUID);
    const grandchild = derivedSessionIdOf(child, 'alpha', UUID);

    expect(parseDerivedSessionId(grandchild)).toEqual({
      parentId: child,
      mark: 'alpha',
      localId: UUID,
    });
    expect(parseDerivedSessionId(child)?.parentId).toBe(UUID);
  });

  /**
   * 本地标识可以以 `-` 开头（逐字节转义的第一个字节就是 `-xx`）。紧跟记号之后会拼出
   * 一个 `--xx-` 形状的伪记号；两位十六进制永远不合记号文法，解析必须跳过它。
   */
  it('本地标识以转义段开头时，拼出的伪记号不会被当成记号', () => {
    const id = derivedSessionIdOf('p', 'beta', '-e6-92-b0.w1');

    expect(id).toBe('p--beta--e6-92-b0.w1');
    expect(parseDerivedSessionId(id)).toEqual({
      parentId: 'p',
      mark: 'beta',
      localId: '-e6-92-b0.w1',
    });
  });

  it('两侧不全、记号不合文法、字符集外的都不是派生会话', () => {
    expect(
      [
        'my-subway-notes',
        '--alpha-x',
        's1--alpha-',
        's1--al-x',
        's1--Alpha-x',
        's1--alpha',
        's1--alpha-x/y',
        `s1--alpha-${'x'.repeat(130)}`,
      ].map(isDerivedSessionId),
    ).toEqual([false, false, false, false, false, false, false, false]);
  });
});

describe('生成时拒绝伪造的嵌套记号', () => {
  it('本地标识里藏一个记号：拼出来会被解析成另一种派生会话，拒绝', () => {
    expect(() => derivedSessionIdOf('p', 'alpha', '-beta-x')).toThrow(TypeError);
    expect(() => derivedSessionIdOf('p', 'alpha', 'x--beta-y')).toThrow(TypeError);
  });

  it('本地标识含 "--"、为空，或拼出来超长，一律拒绝', () => {
    expect(() => derivedSessionIdOf('p', 'alpha', 'x--9')).toThrow(TypeError);
    expect(() => derivedSessionIdOf('p', 'alpha', '')).toThrow(TypeError);
    expect(() => derivedSessionIdOf('p', 'alpha', 'x'.repeat(130))).toThrow(TypeError);
  });

  it('父会话或记号不合格，拒绝', () => {
    expect(() => derivedSessionIdOf('', 'alpha', 'x')).toThrow(TypeError);
    expect(() => derivedSessionIdOf('p', 'ab', 'x')).toThrow(TypeError);
    expect(() => derivedSessionIdOf('p', 'al-pha', 'x')).toThrow(TypeError);
  });
});

describe('记号归属', () => {
  const owners = derivedSessionOwnersOf([
    { ownerId: 'fixture.plugin.one', mark: 'alpha', attested: true },
    { ownerId: 'fixture.plugin.two', mark: 'beta', attested: false },
  ]);

  it('派生会话按记号归到登记它的插件', () => {
    expect(owners.resolve(derivedSessionIdOf('p', 'alpha', 'x'))).toEqual({
      parentId: 'p',
      mark: 'alpha',
      localId: 'x',
      ownerId: 'fixture.plugin.one',
      attested: true,
    });
    expect(owners.resolve(derivedSessionIdOf('p', 'beta', 'x'))?.ownerId).toBe(
      'fixture.plugin.two',
    );
  });

  it('未登记的记号格式上仍是派生会话，但没有归属', () => {
    const id = derivedSessionIdOf('p', 'gamma', 'x');

    expect(isDerivedSessionId(id)).toBe(true);
    expect(owners.resolve(id)).toBeUndefined();
  });

  it('两个插件登记同一个记号，两边都不认', () => {
    const contested = derivedSessionOwnersOf([
      { ownerId: 'fixture.plugin.one', mark: 'alpha', attested: true },
      { ownerId: 'fixture.plugin.two', mark: 'alpha', attested: true },
    ]);

    expect(contested.resolve(derivedSessionIdOf('p', 'alpha', 'x'))).toBeUndefined();
  });

  it('普通会话没有归属', () => {
    expect(owners.resolve('p')).toBeUndefined();
  });
});
