/* eslint-env browser */
export function documentEvidence() {
  const shown = (node) => Boolean(node.getClientRects().length && !node.closest('[hidden]'));
  const rows = (selector, project) =>
    [...document.querySelectorAll(selector)].map((node) => ({
      ...project(node),
      shown: shown(node),
    }));
  return {
    readyState: document.readyState,
    scheme: document.documentElement?.dataset.scheme,
    instrumentationErrors: window.__r27gInstrumentationErrors ?? [],
    probe: window.__r27g?.status(),
    schemes: rows('[data-scheme-option]', (node) => ({
      scheme: node.dataset.schemeOption,
      active: node.dataset.active,
      pressed: node.getAttribute('aria-pressed'),
    })),
    surfaces: rows('[data-surface-ready],[data-plugin-settings-failed]', (node) => ({
      ready: node.getAttribute('data-surface-ready'),
      failed: node.hasAttribute('data-plugin-settings-failed'),
    })),
    alerts: rows('[role="alert"],.state,[role="status"][class*="runtimeNotice"]', (node) => ({
      text: node.textContent?.slice(0, 1200),
    })),
  };
}
export async function failureEvidence(page, result, output, name) {
  result.evidence = await Promise.all(
    page.frames().map(async (frame, index) => {
      try {
        return {
          index,
          path: new URL(frame.url() || 'about:blank').pathname,
          document: await frame.evaluate(documentEvidence),
        };
      } catch (error) {
        return { index, error: error.message };
      }
    }),
  );
  if (page.isClosed()) {
    return;
  }
  try {
    result.screenshot = `${name}.png`;
    await page.screenshot({ path: `${output}/${result.screenshot}`, timeout: 3000 });
  } catch (error) {
    result.screenshotError = error.message;
  }
}
