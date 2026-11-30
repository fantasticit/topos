import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
it('输入工具的共享规格与模型、发送均引用同一高度令牌', () => {
  const shared = readFileSync(resolve('src/shared/theme/design-language.css'), 'utf8');
  const send = readFileSync(resolve('src/shared/ui/composer-send-button.module.css'), 'utf8');
  const model = readFileSync(resolve('src/features/models/ui/composer-model.module.css'), 'utf8');
  const rules =
    shared.replace(/\s+/gu, ' ').match(/:root \[data-composer-tools\] :is\([^}]+\}/su)?.[0] ?? '';
  const references = [rules, send, model].map(
    (source) => source.match(/(?:min-)?height:\s*(var\(--composer-tool-height[^;]*);/u)?.[1],
  );
  expect(references.every((one) => one?.startsWith('var(--composer-tool-height'))).toBe(true);
  expect(shared.match(/--composer-tool-height:\s*var\(([^)]+)\)/u)?.[1]).toBe('--control-h-md');
});
