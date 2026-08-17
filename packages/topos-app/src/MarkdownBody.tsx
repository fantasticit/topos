import type { ComponentProps, HTMLAttributes, ReactNode } from 'react';
import { Streamdown } from 'streamdown';
import 'streamdown/styles.css';

/**
 * 转录里的 markdown。Streamdown 默认代码块带 `contain-intrinsic-size: 200px`，
 * 短 JSON 下面会空出一整块；本仓库又没有 Tailwind，那套 chrome 也套不上。
 * 围栏因此退化成我们自己的 `pre`，列表/表格仍走 Streamdown。
 */
export function MarkdownBody(props: {
  text: string;
  live: boolean;
  animating?: boolean;
}): ReactNode {
  return (
    <Streamdown
      mode={props.live ? 'streaming' : 'static'}
      parseIncompleteMarkdown={props.live}
      isAnimating={props.animating === true}
      controls={false}
      lineNumbers={false}
      /*
       * 这里的 `as` 是第三方类型自身打架，不是本仓库的类型漏洞：Streamdown 的
       * `Components` 索引签名要求 `Record<string, unknown> & ExtraProps`，而 `pre`
       * 那一槽又单独要求 `HTMLPreElement` 的属性——同一个对象字面量满足不了两边。
       * 转换**收敛在这一处**，`Fence` 自己仍然是老老实实标注的。
       */
      components={{ pre: Fence } as NonNullable<ComponentProps<typeof Streamdown>['components']>}
    >
      {props.text}
    </Streamdown>
  );
}

/*
 * 入参类型必须对上 Streamdown 的 `Components` 索引签名（`Record<string, unknown>`
 * 加它自己的 `ExtraProps`），否则 `components={{ pre: Fence }}` 通不过
 * `tsc -p tsconfig.build.json`——而 `vite build` 走不到那一步，只有打包时才炸。
 */
function Fence(props: HTMLAttributes<HTMLPreElement>): ReactNode {
  return <pre>{props.children}</pre>;
}
