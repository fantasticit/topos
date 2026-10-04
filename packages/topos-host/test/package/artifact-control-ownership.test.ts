import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return filesUnder(full);
    }
    return entry.endsWith('.ts') ? [full] : [];
  });
}

const ARTIFACT_OWNER_SYMBOLS = [
  'artifactRowOf',
  'retrieveArtifact',
  'revealArtifact',
  'deleteArtifactFile',
  'thumbnailArtifact',
  'deliveredPathOf',
  'revealTargetOf',
  'RevealSource',
  'artifactQueryOf',
  'searchAllLibraries',
  'lookupAvailableArtifact',
] as const;

describe('产物控制面所有权', () => {
  it('Host 只保留 legacy route 薄委托，不再实现产物领域操作', () => {
    const offenders = filesUnder(srcRoot).flatMap((file) => {
      const relative = path.relative(packageRoot, file);
      const text = readFileSync(file, 'utf8');
      return ARTIFACT_OWNER_SYMBOLS.filter((symbol) => text.includes(symbol)).map(
        (symbol) => `${relative}: ${symbol}`,
      );
    });

    expect(offenders).toEqual([]);
    expect(existsSync(path.join(srcRoot, 'library-rpc.ts'))).toBe(false);
    expect(existsSync(path.join(srcRoot, 'library-thumbnail.ts'))).toBe(false);
  });
});
