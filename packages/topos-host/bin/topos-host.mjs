#!/usr/bin/env node
import { startFromArgv } from '../dist/main.js';

await startFromArgv(process.argv.slice(2));
