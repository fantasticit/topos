import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  readonly app?: { readonly windows?: readonly { readonly dragDropEnabled?: boolean }[] };
};

describe('网页拖拽由界面处理', () => {
  it('关闭壳对系统拖放的接管，让队列排序与输入框文件拖放收到 HTML 事件', () => {
    expect(conf.app?.windows?.map((window) => window.dragDropEnabled)).toEqual([false, false]);
  });
});
