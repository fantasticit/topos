/**
 * **一个工具步骤的帧，压成有界的一小串**（执行导轨 B1）。
 *
 * 卡上的工具行由界面按与转录同一份折法（`@topos/ui` 的 `tool-row`）从帧折出来——节点侧不折（那份
 * 折法住在界面库里，不进本插件的运行时依赖）。但帧不能原样攒：入参可能是一整篇文件正文，进度可能
 * 有几千帧，而整张卡的实例载荷有 64 KiB 上限。所以这里只做**不改变折出结果**的压缩：
 *
 *  - 入参里每个字符串截到 {@link INPUT_STRING_LIMIT}：折法只取入参正文的前 2000 字、摘要的第一行
 *    与留存入参的前 200 字，截在 2000 以后不影响任何一格；
 *  - 进度帧并成一帧，只留头尾各 {@link PROGRESS_KEEP} 字，用 `omitted` 说出中间省掉了多少——
 *    折法只看头 140、尾 60 与总长，并成一帧与逐帧折逐字相同；
 *  - `tool.pending` 只留最后一帧，开始与收场各一帧。
 */
const INPUT_STRING_LIMIT = 2_000;
const INPUT_ARRAY_LIMIT = 200;
const INPUT_DEPTH_LIMIT = 6;
const PROGRESS_KEEP = 1_000;

type Frame = Readonly<Record<string, unknown>>;

/** 一个工具步骤的压缩态（节点侧底稿，不上线）。 */
export interface ToolFrameBook {
  readonly pending?: Frame | undefined;
  readonly started?: Frame | undefined;
  readonly progress?:
    { readonly head: string; readonly tail: string; readonly total: number } | undefined;
  readonly finished?: Frame | undefined;
}

function bounded(value: unknown, depth: number): unknown {
  if (typeof value === 'string') {
    return value.length <= INPUT_STRING_LIMIT ? value : value.slice(0, INPUT_STRING_LIMIT);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (depth >= INPUT_DEPTH_LIMIT) {
    return Array.isArray(value) ? [] : {};
  }
  if (Array.isArray(value)) {
    return value.slice(0, INPUT_ARRAY_LIMIT).map((one) => bounded(one, depth + 1));
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, one]) => [
      key,
      bounded(one, depth + 1),
    ]),
  );
}

/** 总长不超过头尾两截时原样留着全文；超过之后头那一截定住、尾那一截随新进度滚动。 */
function progressOf(book: ToolFrameBook, text: string): NonNullable<ToolFrameBook['progress']> {
  const previous = book.progress;
  const total = (previous?.total ?? 0) + text.length;
  if (previous === undefined || previous.total <= PROGRESS_KEEP * 2) {
    const full = `${previous?.head ?? ''}${previous?.tail ?? ''}${text}`;
    return total <= PROGRESS_KEEP * 2
      ? { head: full, tail: '', total }
      : { head: full.slice(0, PROGRESS_KEEP), tail: full.slice(-PROGRESS_KEEP), total };
  }
  return { head: previous.head, tail: `${previous.tail}${text}`.slice(-PROGRESS_KEEP), total };
}

/** 并进一帧。 */
export function withToolFrame(book: ToolFrameBook, frame: Frame): ToolFrameBook {
  if (frame.type === 'tool.pending') {
    return { ...book, pending: frame };
  }
  if (frame.type === 'tool.started') {
    return {
      ...book,
      started: { ...frame, ...('input' in frame ? { input: bounded(frame.input, 0) } : {}) },
    };
  }
  if (frame.type === 'tool.progress') {
    const text = typeof frame.text === 'string' ? frame.text : '';
    return text === '' ? book : { ...book, progress: progressOf(book, text) };
  }
  return frame.type === 'tool.finished' ? { ...book, finished: frame } : book;
}

function mergedProgressOf(book: ToolFrameBook, callId: string): Frame | undefined {
  const progress = book.progress;
  if (progress === undefined) {
    return undefined;
  }
  if (progress.total <= PROGRESS_KEEP * 2) {
    return { type: 'tool.progress', callId, text: progress.head };
  }
  return {
    type: 'tool.progress',
    callId,
    text: `${progress.head}${progress.tail}`,
    omitted: progress.total - PROGRESS_KEEP * 2,
  };
}

/** 压缩态 → 交给界面折的那一串帧（顺序与原帧相同）。 */
export function toolFramesOf(book: ToolFrameBook, callId: string): readonly Frame[] {
  return [book.pending, book.started, mergedProgressOf(book, callId), book.finished].filter(
    (one): one is Frame => one !== undefined,
  );
}

/** 从交给界面的那一串帧还原压缩态（卡上只存帧，不另存底稿）。 */
export function toolFrameBookOf(frames: readonly Frame[]): ToolFrameBook {
  let book: ToolFrameBook = {};
  for (const frame of frames) {
    if (frame.type !== 'tool.progress') {
      book = withToolFrame(book, frame);
      continue;
    }
    const text = typeof frame.text === 'string' ? frame.text : '';
    const omitted = typeof frame.omitted === 'number' ? frame.omitted : 0;
    book =
      omitted > 0
        ? {
            ...book,
            progress: {
              head: text.slice(0, PROGRESS_KEEP),
              tail: text.slice(PROGRESS_KEEP),
              total: text.length + omitted,
            },
          }
        : { ...book, progress: { head: text, tail: '', total: text.length } };
  }
  return book;
}
