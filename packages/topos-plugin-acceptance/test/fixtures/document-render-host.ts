/**
 * 文档渲染验收的主机夹具：**不替换插件里的任何一环**，只替换主机事实——
 *
 * - 一个假的 `soffice`（shell 脚本，只会答 `--version`），经用户级配置的显式路径交给插件；
 *   插件照产线那样探测、在沙箱里起它读版本。本机装没装 LibreOffice 因此不影响结果；
 * - 一份手写的最小 PDF（PDF 不经转换，直接由真 PDFium 光栅化）。
 */
import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { readSystemConfig, writeSystemConfig, type DocStore } from '@topos/core';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

export const DOCUMENT_RENDER_PLUGIN = '@topos/plugin-document-render';
const CONFIG_KEY = 'topos.document-render';

/** 写一个只会答版本号的假 `soffice`，返回它的绝对路径。 */
export async function writeFakeSoffice(dir: string): Promise<string> {
  const executable = path.join(dir, 'fake-soffice');
  await writeFile(executable, '#!/bin/sh\necho "LibreOffice 26.8.1.2 fixture"\n');
  await chmod(executable, 0o755);
  return executable;
}

/** 直接写用户级配置的显式路径（绕过配置页的校验，好造出「路径无效」）。 */
export async function configureSofficePath(docs: DocStore, sofficePath: string): Promise<void> {
  const config = await readSystemConfig(docs);
  await writeSystemConfig(docs, {
    ...config,
    extensions: { ...(config.extensions ?? {}), [CONFIG_KEY]: { sofficePath } },
  });
}

/** 「插件」页上本插件那一行的 `needsConfig`。 */
export async function needsConfigOf(host: ToposHost): Promise<string | undefined> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'plugin.list' });
  const rows = ('result' in reply ? reply.result : []) as readonly {
    readonly id: string;
    readonly enablement: { readonly needsConfig?: string };
  }[];
  return rows.find((row) => row.id === DOCUMENT_RENDER_PLUGIN)?.enablement.needsConfig;
}

/** 每页一块实心矩形的最小 PDF（手写，对象偏移逐字节算出）。 */
export function minimalPdf(pages: readonly (readonly [number, number])[]): Uint8Array {
  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 3 + index * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pages.length)} >>`;
  pages.forEach(([width, height], index) => {
    const pageId = 3 + index * 2;
    const content = `0 0 0 rg 20 20 ${String(width / 2)} ${String(height / 2)} re f`;
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(width)} ${String(height)}] /Contents ${String(pageId + 1)} 0 R >>`;
    objects[pageId + 1] = `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`;
  });
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = body.length;
    body += `${String(id)} 0 obj\n${objects[id] ?? ''}\nendobj\n`;
  }
  const xrefAt = body.length;
  body += `xref\n0 ${String(objects.length)}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    body += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${String(objects.length)} /Root 1 0 R >>\nstartxref\n${String(xrefAt)}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}
