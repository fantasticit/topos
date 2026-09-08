import { readFileSync } from 'node:fs';

const source = new URL('../assets/icon.png', import.meta.url);
export const TENCENT_MEETING_ICON = `data:image/png;base64,${readFileSync(source).toString('base64')}`;
