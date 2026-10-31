import { FileImage, FileText } from '@phosphor-icons/react';
import { isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';

import { localReferencePathOf } from '../lib/local-reference-path.js';
import { useLocalReferenceResolver, type LocalReferenceVerdict } from './LocalReferenceProvider.js';

/** 没有注入解析器的地方（插件页面等）：说清为什么不能点，指向用户自己能做的事。 */
const NO_RESOLVER: LocalReferenceVerdict = {
  kind: 'unavailable',
  reason: '无法在此处预览：当前页面不支持打开本地文件。可在文件管理器中按此路径查找。',
};

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(textOf).join('');
  }
  return isValidElement(node) ? textOf((node.props as { children?: ReactNode }).children) : '';
}

interface LocalReferenceProps {
  readonly 'data-local-ref'?: string;
  readonly 'data-kind'?: string;
  readonly children?: ReactNode;
}

/**
 * 正文里的本地引用（`rehypeLocalReferences` 产出的 `local-ref` 元素）。
 *
 * 两档（design.md D7，UX-01）：
 *
 * - **文件链接**：`<button>`，不是 `<a>`——它没有地址，`href` 写什么都会让中键、「复制链接地址」
 *   与浏览器的默认导航给出错误结果。前置文件字形 + 虚线下划线，与外链靠形状区分，颜色只是第三重。
 * - **降级档**：解析器判不可打开、点击后宿主拒绝，或根本没有解析器——原文字加降一档的原路径，
 *   不是可点元素；悬停给三段式说明。点击后才转进这一档时焦点留在原位（UX-04）。
 */
export function MarkdownLocalReference(props: LocalReferenceProps): ReactNode {
  const raw = props['data-local-ref'] ?? '';
  const resolver = useLocalReferenceResolver();
  const [rejected, setRejected] = useState<LocalReferenceVerdict | null>(null);
  const opening = useRef(false);
  const degraded = useRef<HTMLSpanElement>(null);
  const verdict = rejected ?? resolver?.resolve(raw) ?? NO_RESOLVER;

  useEffect(() => {
    if (rejected !== null) {
      degraded.current?.focus();
    }
  }, [rejected]);

  if (verdict.kind === 'unavailable' || resolver === undefined) {
    const label = textOf(props.children);
    return (
      <span
        ref={degraded}
        data-md-local-ref="unavailable"
        title={verdict.kind === 'unavailable' ? verdict.reason : undefined}
        {...(rejected === null ? {} : { tabIndex: -1 })}
      >
        {label === raw ? null : <>{props.children} </>}
        <span data-md-local-path="">{raw}</span>
      </span>
    );
  }
  const image = props['data-kind'] === 'image' || IMAGE_EXTENSIONS.test(localReferencePathOf(raw));
  const hint = `在侧边栏中预览 ${verdict.path}`;
  return (
    <button
      type="button"
      data-md-file-link=""
      title={hint}
      aria-label={`${textOf(props.children)}：${hint}`}
      onClick={() => {
        // 宿主判定在飞时不重复发起：连点两下只算一次。
        if (opening.current) {
          return;
        }
        opening.current = true;
        void resolver
          .open(raw)
          .then((result) => {
            if (result.kind === 'unavailable') {
              setRejected(result);
            }
          })
          .finally(() => {
            opening.current = false;
          });
      }}
    >
      {image ? <FileImage aria-hidden size="1.05em" /> : <FileText aria-hidden size="1.05em" />}
      {props.children}
    </button>
  );
}
