import { readFileSync } from 'node:fs';
import { planDeliveries } from './src/plan.mjs';

const input = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify(planDeliveries(input.jobs, input.completed ?? [])));
