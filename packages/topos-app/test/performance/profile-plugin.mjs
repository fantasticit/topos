// 仅诊断构建启用。对具名 JSX 组件插入 Profiler；普通生产基线不加载本插件。
export function profilerBabelPlugin({ types: t }) {
  return {
    visitor: {
      Program: {
        enter(path) {
          path.setData('profiled', false);
        },
        exit(path) {
          if (path.getData('profiled')) {
            path.unshiftContainer(
              'body',
              t.importDeclaration(
                [t.importSpecifier(t.identifier('R27gProfiler'), t.identifier('Profiler'))],
                t.stringLiteral('react'),
              ),
            );
          }
        },
      },
      JSXElement: {
        exit(path, state) {
          const name = path.node.openingElement.name;
          if (
            !t.isJSXIdentifier(name) ||
            !/^[A-Z]/.test(name.name) ||
            name.name === 'R27gProfiler'
          ) {
            return;
          }
          const original = path.node;
          const file = state.filename.replaceAll('\\', '/').split('/packages/').at(-1);
          const tag = t.jsxIdentifier('R27gProfiler');
          const callback = t.arrowFunctionExpression(
            [t.restElement(t.identifier('args'))],
            t.optionalCallExpression(
              t.memberExpression(t.identifier('window'), t.identifier('__r27gProfiler')),
              [t.spreadElement(t.identifier('args'))],
              true,
            ),
          );
          path.replaceWith(
            t.jsxElement(
              t.jsxOpeningElement(tag, [
                t.jsxAttribute(t.jsxIdentifier('id'), t.stringLiteral(`${file}:${name.name}`)),
                t.jsxAttribute(t.jsxIdentifier('onRender'), t.jsxExpressionContainer(callback)),
                // 把原有 key 放在外层，避免仅因埋点破坏原有列表身份。
                ...original.openingElement.attributes.filter(
                  (a) => t.isJSXAttribute(a) && a.name.name === 'key',
                ),
              ]),
              t.jsxClosingElement(tag),
              [original],
            ),
          );
          path.findParent((p) => p.isProgram()).setData('profiled', true);
          path.skip();
        },
      },
    },
  };
}
