import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const config = JSON.parse(
  readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
);
export const PRODUCT_NAME = config.productName;
export const WINDOWS_EXECUTABLE = `${PRODUCT_NAME}.exe`;
export const BINARY_CONFIG = JSON.stringify({ mainBinaryName: PRODUCT_NAME });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(process.argv[2] === 'config' ? BINARY_CONFIG : PRODUCT_NAME);
}
