import {
  parse,
  Lang,
  type Edit,
  type NapiConfig,
  type SgNode
} from '@ast-grep/napi';
import type {Options, CodeMod, TestResult} from '../shared.js';
import {getRangeForNode} from '../typescript-utils.js';

const mathPowRule: NapiConfig = {
  rule: {
    pattern: 'Math.pow($BASE, $EXPONENT)'
  }
};

// Parents which bind tighter than `**`, or can't have it as an operand
const parentKindsNeedingParens = new Set<string>([
  'await_expression',
  'call_expression',
  'member_expression',
  'non_null_expression',
  'type_assertion',
  'unary_expression'
]);

function needsParens(node: SgNode): boolean {
  const parent = node.parent();
  if (!parent) {
    return false;
  }
  if (parent.kind() === 'binary_expression') {
    return (
      parent.field('operator')?.text() === '**' &&
      parent.field('left')?.id() === node.id()
    );
  }
  if (parent.kind() === 'subscript_expression') {
    return parent.field('object')?.id() === node.id();
  }
  return parentKindsNeedingParens.has(String(parent.kind()));
}

export const codemod: CodeMod = {
  test(options: Options): TestResult {
    const ast = parse(Lang.TypeScript, options.source);
    const root = ast.root();

    const node = root.find(mathPowRule);
    return node
      ? {hasMatch: true, range: getRangeForNode(node)}
      : {hasMatch: false};
  },
  apply(options: Options): string {
    let source = options.source;

    while (true) {
      const ast = parse(Lang.TypeScript, source);
      const root = ast.root();

      const mathPowCalls = root.findAll(mathPowRule);
      if (mathPowCalls.length === 0) {
        break;
      }

      const edits: Edit[] = [];

      for (const node of mathPowCalls) {
        const base = node.getMatch('BASE');
        const exponent = node.getMatch('EXPONENT');
        if (base && exponent) {
          const baseText = base.text();
          const exponentText = exponent.text();
          const power = `(${baseText}) ** (${exponentText})`;
          const edit = node.replace(needsParens(node) ? `(${power})` : power);
          edits.push(edit);
        }
      }

      const newSource = root.commitEdits(edits);
      if (newSource === source) {
        break;
      }
      source = newSource;
    }

    return source;
  }
};
