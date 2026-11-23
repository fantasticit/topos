import { readFileSync } from 'node:fs';
import { applyEvents } from './src/ledger.mjs';

const request = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify({ balances: applyEvents(request.events) }));
