import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('standalone process capability 边界', () => {
  it('owner runtime 不自建 Node supervisor fallback', () => {
    const source = readFileSync(path.join(packageRoot, 'src/node/standalone-runtime.ts'), 'utf8');

    expect(source).not.toMatch(/createNodeProcessSupervisor|resolveProgram/u);
  });
});
