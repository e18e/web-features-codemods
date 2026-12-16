import {
  parse,
  Lang,
  type Edit,
  type NapiConfig,
  type SgNode
} from '@ast-grep/napi';
import type {Options, CodeMod, TestResult} from '../shared.js';
import {getRangeForNode} from '../typescript-utils.js';

const ternaryPatterns: NapiConfig = {
  rule: {
    any: [
      {pattern: '$VALUE !== null && $VALUE !== undefined ? $VALUE : $DEFAULT'},
      {pattern: '$VALUE !== undefined && $VALUE !== null ? $VALUE : $DEFAULT'},
      {pattern: '$VALUE === null || $VALUE === undefined ? $DEFAULT : $VALUE'},
      {pattern: '$VALUE === undefined || $VALUE === null ? $DEFAULT : $VALUE'},
      {pattern: '$VALUE != null ? $VALUE : $DEFAULT'},
      {pattern: '$VALUE == null ? $DEFAULT : $VALUE'}
    ]
  }
};

const ifNullishAssignment: NapiConfig = {
  rule: {
    not: {has: {kind: 'else_clause'}},
    any: [
      {
        pattern:
          'if ($VALUE === null || $VALUE === undefined) { $VALUE = $DEFAULT }'
      },
      {
        pattern:
          'if ($VALUE === undefined || $VALUE === null) { $VALUE = $DEFAULT }'
      },
      {pattern: 'if ($VALUE == null) { $VALUE = $DEFAULT }'}
    ]
  }
};

// Expressions which `??` can't have on its right side without parentheses
const looseKinds = new Set<string>([
  'arrow_function',
  'assignment_expression',
  'augmented_assignment_expression',
  'ternary_expression',
  'yield_expression'
]);

function getDefaultText(node: SgNode): string {
  const operator = node.field('operator')?.text();
  const needsParens =
    looseKinds.has(String(node.kind())) ||
    operator === '||' ||
    operator === '&&';
  return needsParens ? `(${node.text()})` : node.text();
}

export const codemod: CodeMod = {
  test(options: Options): TestResult {
    const ast = parse(Lang.TypeScript, options.source);
    const root = ast.root();

    const node = root.find(ternaryPatterns) ?? root.find(ifNullishAssignment);
    return node
      ? {hasMatch: true, range: getRangeForNode(node)}
      : {hasMatch: false};
  },
  apply(options: Options): string {
    const ast = parse(Lang.TypeScript, options.source);
    const root = ast.root();
    const edits: Edit[] = [];

    const ternaryMatches = root.findAll(ternaryPatterns);
    for (const node of ternaryMatches) {
      const value = node.getMatch('VALUE');
      const defaultVal = node.getMatch('DEFAULT');
      if (value && defaultVal) {
        const edit = node.replace(
          `${value.text()} ?? ${getDefaultText(defaultVal)}`
        );
        edits.push(edit);
      }
    }

    const ifNullishMatches = root.findAll(ifNullishAssignment);
    for (const node of ifNullishMatches) {
      const value = node.getMatch('VALUE');
      const defaultVal = node.getMatch('DEFAULT');
      if (value && defaultVal) {
        const edit = node.replace(`${value.text()} ??= ${defaultVal.text()}`);
        edits.push(edit);
      }
    }

    return root.commitEdits(edits);
  }
};
