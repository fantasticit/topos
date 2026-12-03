import { launchChromium } from './chromium-pipe.js';
import type { BrowserAction, BrowserBackend } from './session.js';

export async function openBrowserBackend(
  executable: string,
  profile: string,
  onNavigate: (url: string) => void,
): Promise<BrowserBackend> {
  const pipe = await launchChromium(executable, profile);
  try {
    const attach = (await pipe.command('Target.attachToTarget', {
      targetId: await pageTargetOf(pipe),
      flatten: true,
    })) as { sessionId: string };
    const call = (method: string, params: Record<string, unknown>, signal?: AbortSignal) =>
      pipe.command(method, params, signal, attach.sessionId);
    pipe.onEvent((method, params, sessionId) => {
      if (method !== 'Page.frameNavigated' || sessionId !== attach.sessionId) {
        return;
      }
      const frame = params.frame as { url?: string; parentId?: string } | undefined;
      if (frame?.url && frame.parentId === undefined) {
        onNavigate(frame.url);
      }
    });
    await call('Page.enable', {});
    return {
      close: pipe.close,
      isConnected: () => pipe.connected,
      async perform(action: BrowserAction, signal: AbortSignal, origins: readonly string[] = []) {
        if (action.kind === 'navigate') {
          return call('Page.navigate', { url: action.url }, signal);
        }
        const result = (await call(
          'Runtime.evaluate',
          { expression: expressionOf(action, origins), returnByValue: true },
          signal,
        )) as { exceptionDetails?: unknown; result?: { value?: unknown } };
        if (result.exceptionDetails) {
          throw new Error('BROWSER_PAGE_ACTION_FAILED');
        }
        return result.result?.value;
      },
    };
  } catch (error) {
    pipe.close();
    throw error;
  }
}
/**
 * 启动参数已经开了一个页面，接管它；只有启动页还没出现时才新建。
 * 否则窗口里会多一个谁都不控制的空白标签，用户在那个标签里操作不会被看到。
 */
async function pageTargetOf(pipe: Awaited<ReturnType<typeof launchChromium>>): Promise<string> {
  const listed = (await pipe.command('Target.getTargets', {})) as {
    targetInfos?: readonly { targetId: string; type: string }[];
  };
  const page = listed.targetInfos?.find((target) => target.type === 'page');
  if (page !== undefined) {
    return page.targetId;
  }
  const created = (await pipe.command('Target.createTarget', { url: 'about:blank' })) as {
    targetId: string;
  };
  return created.targetId;
}
function expressionOf(
  action: Exclude<BrowserAction, { kind: 'navigate' }>,
  origins: readonly string[],
): string {
  const guard = `if(!${JSON.stringify(origins)}.includes(location.origin))throw new Error('origin');`;
  if (action.kind === 'inspect') {
    return `(()=>{${guard}return {url:location.href,title:document.title,text:document.body.innerText.slice(0,16000)};})()`;
  }
  if (action.selector.length > 1024) {
    throw new Error('BROWSER_SELECTOR_INVALID');
  }
  const prefix = `(()=>{${guard}const el=document.querySelector(${JSON.stringify(action.selector)});if(!el)throw new Error('missing');`;
  if (action.kind === 'click') {
    return `${prefix}if(el.type==='file'||el.type==='submit'||el.hasAttribute('download'))throw new Error('additional-approval');el.click();return true;})()`;
  }
  if (action.text.length > 32_768) {
    throw new Error('BROWSER_INPUT_TOO_LARGE');
  }
  return `${
    prefix
  }if(el.type==='password'||el.type==='file'||!('value' in el))throw new Error('secure');el.value=${JSON.stringify(action.text)};el.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`;
}
