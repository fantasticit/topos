import { readFile, writeFile } from 'node:fs/promises';
import { parseLocalModelSources } from '../packages/topos-host/dist/local-model-import-schema.js';

const source = new URL('../distribution/topos-model-import-sources.json', import.meta.url);
const raw = await readFile(source, 'utf8');
parseLocalModelSources(JSON.parse(raw));
await writeFile(
  new URL('../packages/topos-host/dist/local-model-import-sources.json', import.meta.url),
  raw,
);

await writeFile(
  new URL('../packages/topos-host/dist/distribution-brand.json', import.meta.url),
  await readFile(new URL('../distribution/topos-brand.json', import.meta.url), 'utf8'),
);
