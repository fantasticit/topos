import { readFileSync } from 'node:fs';
import { summarize } from './src/analysis.mjs';

const request = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify(summarize(request.rows)));
