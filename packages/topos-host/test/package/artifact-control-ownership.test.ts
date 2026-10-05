import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');
const srcRoot = path.join(packageRoot, 'src');

function filesUnder(root: string): string[] {
  return readdirSync(root).flatMap((entry) => {
    const file = path.join(root, entry);
    return statSync(file).isDirectory() ? filesUnder(file) : [file];
  });
}

it('Host 不保留 Artifact 专用控制路由、实现文件或绑定', () => {
  const control = readFileSync(path.join(srcRoot, 'control.ts'), 'utf8');
  const packageConfig = [
    readFileSync(path.join(packageRoot, 'tsconfig.json'), 'utf8'),
    readFileSync(path.join(packageRoot, 'vitest.config.ts'), 'utf8'),
  ].join('\n');
  const artifactDomainSymbols =
    /artifactRowOf|retrieveArtifact|revealArtifact|deleteArtifactFile|thumbnailArtifact|deliveredPathOf|revealTargetOf|RevealSource|artifactQueryOf|searchAllLibraries|lookupAvailableArtifact/u;
  const offenders = filesUnder(srcRoot)
    .filter((file) => /\.(?:ts|tsx)$/u.test(file))
    .filter((file) => artifactDomainSymbols.test(readFileSync(file, 'utf8')))
    .map((file) => path.relative(packageRoot, file));

  expect(offenders).toEqual([]);
  expect(existsSync(path.join(srcRoot, 'library-rpc.ts'))).toBe(false);
  expect(existsSync(path.join(srcRoot, 'library-thumbnail.ts'))).toBe(false);
  expect(existsSync(path.join(srcRoot, 'library-control.ts'))).toBe(false);
  expect(control).not.toMatch(/library-control|ARTIFACT_CONTROL_METHODS|handleLibrary/u);
  expect(packageConfig).not.toContain('@topos/plugin-artifact/node');
});
