/**
 * 派生运行的投影口：投影器按挂上的顺序依次裁、随配置传给孙辈、只许收窄。
 *
 * 判据全是结构的——投影之后口袋里还剩哪些键、标志取什么值、越界时抛的错误码。
 */
import { describe, expect, it } from 'vitest';

import type { AgentConfig } from '@/composition/agent';
import {
  DerivedRunProjectionError,
  projectDerivedRunConfig,
  type DerivedRunProjector,
} from '@/composition/derived-run';

const OWNED_KEY = 'owner.config';
const OWNED_FLAG = 'ownerRole';

/** 一块能力的投影器：派生给别人时删掉自己的键、关掉自己的标志；派生给自己时原样。 */
const ownerProjector: DerivedRunProjector = (derived, view) => {
  if (derived.mark === 'own') {
    return view;
  }
  const rest = Object.fromEntries(
    Object.entries(view.extensions).filter(([key]) => key !== OWNED_KEY),
  );
  return { extensions: rest, flags: { ...view.flags, [OWNED_FLAG]: false } };
};

function configWith(projectors: readonly DerivedRunProjector[]): AgentConfig {
  return {
    modelName: 'm',
    extensions: { [OWNED_KEY]: { role: 'lead' }, 'other.config': 1 },
    promptContext: { flags: { [OWNED_FLAG]: true, otherFlag: true }, vars: { v: 'x' } },
    derivedRunProjectors: projectors,
  } as never as AgentConfig;
}

describe('projectDerivedRunConfig', () => {
  it('派生给别人时，主人删掉自己的键、关掉自己的标志，别人的原样留着', () => {
    const projected = projectDerivedRunConfig(configWith([ownerProjector]), { mark: 'sub' });

    expect(Object.keys(projected.extensions ?? {})).toEqual(['other.config']);
    expect(projected.promptContext?.flags).toEqual({ [OWNED_FLAG]: false, otherFlag: true });
    expect(projected.promptContext?.vars).toEqual({ v: 'x' });
  });

  it('派生给主人自己时原样保留', () => {
    const projected = projectDerivedRunConfig(configWith([ownerProjector]), { mark: 'own' });

    expect(Object.keys(projected.extensions ?? {}).sort()).toEqual(['other.config', OWNED_KEY]);
    expect(projected.promptContext?.flags?.[OWNED_FLAG]).toBe(true);
  });

  it('投影器随配置传下去：孙辈再派生一次仍经过它', () => {
    const child = projectDerivedRunConfig(configWith([ownerProjector]), { mark: 'own' });
    const grandchild = projectDerivedRunConfig(child, { mark: 'sub' });

    expect(grandchild.derivedRunProjectors).toEqual([ownerProjector]);
    expect(Object.keys(grandchild.extensions ?? {})).toEqual(['other.config']);
  });

  it('没挂投影器时原样返回同一个对象', () => {
    const config = configWith([]);

    expect(projectDerivedRunConfig(config, { mark: 'sub' })).toBe(config);
  });

  it('多出一个键即抛', () => {
    const widen: DerivedRunProjector = (_derived, view) => ({
      ...view,
      extensions: { ...view.extensions, 'new.config': true },
    });

    expect(() => projectDerivedRunConfig(configWith([widen]), { mark: 'sub' })).toThrow(
      DerivedRunProjectionError,
    );
  });

  it('把假或缺席的标志改成真即抛', () => {
    const raise: DerivedRunProjector = (_derived, view) => ({
      ...view,
      flags: { ...view.flags, absentFlag: true },
    });

    expect(() => projectDerivedRunConfig(configWith([raise]), { mark: 'sub' })).toThrow(
      DerivedRunProjectionError,
    );
  });

  it('留下的键换了值即抛', () => {
    const swap: DerivedRunProjector = (_derived, view) => ({
      ...view,
      extensions: { ...view.extensions, [OWNED_KEY]: { role: 'lead' } },
    });

    expect(() => projectDerivedRunConfig(configWith([swap]), { mark: 'sub' })).toThrow(
      DerivedRunProjectionError,
    );
  });

  it('删掉一个标志即抛', () => {
    const drop: DerivedRunProjector = (_derived, view) => ({
      ...view,
      flags: Object.fromEntries(
        Object.entries(view.flags).filter(([name]) => name !== 'otherFlag'),
      ),
    });

    expect(() => projectDerivedRunConfig(configWith([drop]), { mark: 'sub' })).toThrow(
      DerivedRunProjectionError,
    );
  });
});
