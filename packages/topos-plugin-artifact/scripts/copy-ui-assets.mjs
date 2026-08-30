import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const source = path.join(packageRoot, 'src', 'ui');
const target = path.join(packageRoot, 'dist', 'ui');

await mkdir(target, { recursive: true });
await Promise.all(
  (await readdir(source))
    .filter((name) => name.endsWith('.module.css'))
    .map((name) => copyFile(path.join(source, name), path.join(target, name))),
);
