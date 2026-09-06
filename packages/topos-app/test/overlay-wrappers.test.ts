import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
/** 包装自己要用 antd 的真身，账本本身不涉及浮层。 */
const ALLOWED = new Set(['AppOverlay.tsx']);

function sources(): readonly { readonly name: string; readonly text: string }[] {
  return readdirSync(SRC)
    .filter((name) => name.endsWith('.tsx') || name.endsWith('.ts'))
    .map((name) => ({ name, text: readFileSync(path.join(SRC, name), 'utf8') }));
}

/**
 * 「此刻有没有浮层开着」靠的是应用自己的账本（`overlay-registry.ts`），而记账挂在
 * `AppModal` / `AppDrawer` / `confirmOverlay` 上。绕过包装直接用 antd 的真身，那个浮层
 * 就不在账上——开着它的时候应用快捷键会从背后穿过去。
 */
it('浮层一律走应用自己的包装，不直接用 antd 的真身', () => {
  const offenders = sources()
    .filter(({ name }) => !ALLOWED.has(name))
    .filter(({ text }) =>
      /<Modal[\s/>]|<Drawer[\s/>]|Modal\.(confirm|info|warning|error|success)\(/.test(text),
    )
    .map(({ name }) => name);
  expect(offenders).toEqual([]);
});
