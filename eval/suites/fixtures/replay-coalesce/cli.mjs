import { readFileSync } from 'node:fs';
import { keepLatestPending } from './src/pending-coalesce.ts';

const request = JSON.parse(readFileSync(0, 'utf8'));
const input = request.refs ? request.refs.map((ref) => request.rows[ref]) : request.rows;
console.log(JSON.stringify(keepLatestPending(input, (row) => row.event).map((row) => row.label)));
