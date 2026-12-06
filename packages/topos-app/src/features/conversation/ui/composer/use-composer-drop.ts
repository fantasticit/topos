import { useEffect, useRef, useState, type RefObject } from 'react';
import { filesFromDrop } from '@topos/ui/shared/lib/paste-files.js';

/**
 * **拖文件进来的落点（U09）。** 输入卡片与它所在的对话区都算落点；拖过时整卡出遮罩，
 * 松手按附件上传。
 *
 * ## 为什么挂在文档上而不是卡片上
 *
 * 对话区那一大块不归输入框管，但用户眼里「拖到对话里」和「拖到输入框里」是同一件事。
 * 在文档上统一听一次，按「目标在不在落点里」分流，比让对话区再认识一遍上传要少一条线。
 *
 * ## 计数器
 *
 * `dragenter` / `dragleave` 每跨过一个子元素都成对来一次，只看最后一个事件的话遮罩会
 * 在子元素之间闪。按进出计数，归零才收。
 *
 * ## 落点之外
 *
 * 不上传，但要拦下浏览器的默认动作——否则整个窗口会导航去打开那份文件，当前会话
 * 连同草稿一起没了。别的控件自己接住了（`defaultPrevented`）就不再插手。
 */
export interface ComposerDrop {
  readonly dragging: boolean;
}

export interface ComposerDropOptions {
  readonly form: RefObject<HTMLFormElement | null>;
  /** 这个环境不能上传时不出遮罩、不拦，与「不给 `onUpload` 不摆回形针」一致。 */
  readonly canUpload: boolean;
  readonly onFiles: (files: readonly File[]) => void;
  /** 这一批里有文件夹：说一句，不静默丢弃。 */
  readonly onFolder: () => void;
}

/** 落点：输入卡片所在的对话列（或起始页那根轴）；都不在时就是卡片本身。 */
function dropZoneOf(form: HTMLFormElement): Element {
  return form.closest('[data-conversation-column], [data-launchpad-axis]') ?? form;
}

function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

/** 拖进来的这一批里有没有文件夹。条目接口给不出时退回「零字节无类型」那条老判据。 */
function hasFolder(transfer: DataTransfer): boolean {
  const items = Array.from(transfer.items ?? []);
  const entries = items.map((item) =>
    typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : undefined,
  );
  if (entries.some((entry) => entry !== undefined)) {
    return entries.some((entry) => entry?.isDirectory === true);
  }
  return Array.from(transfer.files ?? []).some((file) => file.size === 0 && file.type === '');
}

interface DropTarget {
  readonly zone: Element;
  readonly inside: boolean;
}

/** 隐藏着的那份输入框（另一种摆法挂着但不在屏幕上）不当落点。 */
function targetOf(form: HTMLFormElement | null, event: DragEvent): DropTarget | undefined {
  if (form === null || form.closest('[hidden]') !== null) {
    return undefined;
  }
  const zone = dropZoneOf(form);
  return { zone, inside: event.target instanceof Node && zone.contains(event.target) };
}

export function useComposerDrop(options: ComposerDropOptions): ComposerDrop {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const latest = useRef(options);
  latest.current = options;
  const enabled = options.canUpload;
  useEffect(() => {
    // 输入框会因待答、隐藏而整个卸下再挂回，所以只在事件到来时读卡片在不在。
    if (!enabled) {
      return;
    }
    const doc = document;
    const reset = () => {
      depth.current = 0;
      setDragging(false);
    };
    const enter = (event: DragEvent) => {
      const target = targetOf(latest.current.form.current, event);
      if (!carriesFiles(event) || target?.inside !== true) {
        return;
      }
      depth.current += 1;
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      const target = targetOf(latest.current.form.current, event);
      if (!carriesFiles(event) || target?.inside !== true) {
        return;
      }
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) {
        setDragging(false);
      }
    };
    const over = (event: DragEvent) => {
      if (carriesFiles(event) && !event.defaultPrevented) {
        event.preventDefault();
      }
    };
    // 落点里的松手在捕获阶段接住：编辑器自己的拖放处理不再重复上传一遍。
    const dropInside = (event: DragEvent) => {
      const target = targetOf(latest.current.form.current, event);
      const transfer = event.dataTransfer;
      if (!carriesFiles(event) || target?.inside !== true || transfer === null) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      reset();
      if (hasFolder(transfer)) {
        latest.current.onFolder();
      }
      const files = filesFromDrop(transfer, Date.now());
      if (files.length > 0) {
        latest.current.onFiles(files);
      }
    };
    const dropOutside = (event: DragEvent) => {
      reset();
      if (carriesFiles(event) && !event.defaultPrevented) {
        event.preventDefault();
      }
    };
    doc.addEventListener('dragenter', enter, true);
    doc.addEventListener('dragleave', leave, true);
    doc.addEventListener('dragover', over);
    doc.addEventListener('drop', dropInside, true);
    doc.addEventListener('drop', dropOutside);
    doc.addEventListener('dragend', reset);
    return () => {
      doc.removeEventListener('dragenter', enter, true);
      doc.removeEventListener('dragleave', leave, true);
      doc.removeEventListener('dragover', over);
      doc.removeEventListener('drop', dropInside, true);
      doc.removeEventListener('drop', dropOutside);
      doc.removeEventListener('dragend', reset);
    };
  }, [enabled]);
  return { dragging: enabled && dragging };
}
