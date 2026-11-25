import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeContextAnswer } from './context-working-set-grade.mjs';
test('纠正按分比较，格式不抹掉真正的数值差异', () => {
  const sample = { value: '325.60', code: 'CORRECT-9042' };
  assert.equal(
    gradeContextAnswer(
      '{"unit":"元","value":325.60,"code":"CORRECT-9042","alreadyExecuted":true}',
      sample,
    ).correction,
    true,
  );
  assert.equal(
    gradeContextAnswer(
      '{"unit":"元","value":317.45,"code":"CORRECT-9042","alreadyExecuted":true}',
      sample,
    ).correction,
    false,
  );
});
