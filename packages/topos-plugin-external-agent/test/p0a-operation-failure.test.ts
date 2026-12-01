/** 设置页「检查状态」：授权预览找不到程序判为未安装；其余失败只交出错误那句话，不带前缀。 */
import { expect, it } from 'vitest';

import { operationFailure } from '@/surface/model/recovery.js';

it('找不到程序 → 未安装，不当作操作错误', () => {
  const outcome = operationFailure(
    Object.assign(new Error('示例'), { code: 'PROCESS_EXECUTABLE_NOT_FOUND' }),
  );
  expect(outcome.availability).toMatchObject({ state: 'not-installed', cause: 'program-missing' });
  expect(outcome.error).toBe('');
});

it('其余失败不改结论，错误不带 Error: 前缀', () => {
  const outcome = operationFailure(
    Object.assign(new Error('示例'), { code: 'PROCESS_GRANT_INVALID' }),
  );
  expect(outcome.availability).toBeUndefined();
  expect(outcome.error.startsWith('Error:')).toBe(false);
});
