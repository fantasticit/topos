import { register } from 'node:module';

register('./source-exports.mjs', import.meta.url);
