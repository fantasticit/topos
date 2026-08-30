import { expect, it } from 'vitest';
import { attachRunInterceptors, registerRunInterceptor } from '@/composition/interceptors.js';

it('准备阶段优先，运行级与全局贡献同排序；未声明者仍是扩展阶段', () => {
  const seen: string[] = [];
  const extension = registerRunInterceptor(
    {
      id: 'phase.extension',
      order: 100,
      attach: () => {
        seen.push('extension');
        return undefined;
      },
    },
    { kind: 'plugin', plugin: 'fixture' },
  );
  const preparation = registerRunInterceptor(
    {
      id: 'phase.preparation',
      phase: 'preparation',
      order: 500,
      attach: () => {
        seen.push('preparation');
        return undefined;
      },
    },
    { kind: 'plugin', plugin: 'fixture' },
  );
  try {
    attachRunInterceptors({} as never, [
      {
        id: 'phase.local',
        phase: 'preparation',
        order: 200,
        attach: () => {
          seen.push('local');
          return undefined;
        },
      },
    ]);
    expect(seen).toEqual(['local', 'preparation', 'extension']);
  } finally {
    extension();
    preparation();
  }
});
