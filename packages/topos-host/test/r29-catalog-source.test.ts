import { expect, it, vi } from 'vitest';
import { hostUserRuntimeAccess } from '@/plugin-user-runtime.js';
it('用户作用域运行时的展示失效接通现有通用目录广播', () => {
  const emitCatalog = vi.fn();
  const runtime = hostUserRuntimeAccess({ emitCatalog, env: {}, process: {} } as never).open();
  runtime.invalidateCatalog?.();
  expect(emitCatalog).toHaveBeenCalledOnce();
});
