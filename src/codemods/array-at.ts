import {
  parse,
  Lang,
  type Edit,
  type NapiConfig,
  type SgNode
} from '@ast-grep/napi';
import type {Options, CodeMod, TestResult} from '../shared.js';
import {getRangeForNode} from '../typescript-utils.js';

const arrayLengthLastIndexRule: NapiConfig = {
  rule: {
    pattern: '$ARRAY[$ARRAY.length - 1]'
  }
};

const wrapperKinds = new Set<string>([
  'parenthesized_expression',
  'non_null_expression',
  'as_expression',
  'satisfies_expression'
]);

// `at()` can't be assigned to or deleted
function isWriteTarget(node: SgNode): boolean {
  let current = node;
  let parent = node.parent();
  while (parent && wrapperKinds.has(String(parent.kind()))) {
    current = parent;
    parent = parent.parent();
  }

  switch (String(parent?.kind())) {
    case 'assignment_expression':
    case 'augmented_assignment_expression':
    case 'assignment_pattern':
    case 'for_in_statement':
      return parent?.field('left')?.id() === current.id();
    case 'pair_pattern':
      return parent?.field('value')?.id() === current.id();
    case 'unary_expression':
      return parent?.field('operator')?.text() === 'delete';
    case 'update_expression':
    case 'array_pattern':
    case 'rest_pattern':
      return true;
    default:
      return false;
  }
}

function findLastIndexReads(root: SgNode): SgNode[] {
  return root
    .findAll(arrayLengthLastIndexRule)
    .filter((node) => !isWriteTarget(node));
}

export const codemod: CodeMod = {
  test(options: Options): TestResult {
    const ast = parse(Lang.TypeScript, options.source);
    const root = ast.root();

    const node = findLastIndexReads(root)[0];
    return node
      ? {hasMatch: true, range: getRangeForNode(node)}
      : {hasMatch: false};
  },
  apply(options: Options): string {
    const ast = parse(Lang.TypeScript, options.source);
    const root = ast.root();

    const arrayLengthLastIndex = findLastIndexReads(root);
    const edits: Edit[] = [];

    for (const node of arrayLengthLastIndex) {
      const array = node.getMatch('ARRAY');
      if (array) {
        const edit = node.replace(`${array.text()}.at(-1)`);
        edits.push(edit);
      }
    }

    return root.commitEdits(edits);
  }
};
