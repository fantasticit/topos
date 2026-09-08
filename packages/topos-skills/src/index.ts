import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUNDLED_SKILLS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'assets',
  'skills',
);
