import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { stageWorkspaceBundledPluginCatalog } from '../packages/topos-plugin-runtime/dist/index.js';

function argumentsOf(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === undefined || value === undefined || !key.startsWith('--')) {
      throw new Error('用法：generate-plugin-catalog --profile <name> --output <catalog-root>');
    }
    values.set(key.slice(2), value);
  }
  const profile = values.get('profile');
  const output = values.get('output');
  if (profile === undefined || output === undefined || values.size !== 2) {
    throw new Error('用法：generate-plugin-catalog --profile <name> --output <catalog-root>');
  }
  return { profile, output };
}

export async function generatePluginCatalog({ workspaceRoot, profile, output }) {
  const policyPath = path.join(workspaceRoot, 'distribution', 'topos-plugin-bundles.json');
  const outputRoot = path.resolve(workspaceRoot, output);
  const catalog = await stageWorkspaceBundledPluginCatalog(
    workspaceRoot,
    await readFile(policyPath, 'utf8'),
    profile,
    outputRoot,
  );
  const outputPath = path.join(outputRoot, 'plugin-catalog.json');
  await mkdir(outputRoot, { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(catalog, undefined, 2)}\n`);
}

const invokedPath = process.argv[1] === undefined ? '' : path.resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  await generatePluginCatalog({ workspaceRoot, ...argumentsOf(process.argv.slice(2)) });
}
