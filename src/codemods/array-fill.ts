import {
  parse,
  Lang,
  type Edit,
  type SgNode,
  type NapiConfig
} from '@ast-grep/napi';
import type {Options, CodeMod, TestResult} from '../shared.js';
import {getRangeForNode} from '../typescript-utils.js';

const arrayFromRule: NapiConfig = {
  rule: {
    pattern: 'Array.from({length: $NUM}, () => $VALUE)'
  }
};

const spreadMapRule: NapiConfig = {
  rule: {
    pattern: '[...Array($NUM)].map(() => $VALUE)'
  }
};

const arrayDeclarationRule: NapiConfig = {
  rule: {
    pattern: {
      context: 'const $NAME = new Array($NUM)',
      selector: 'variable_declarator'
    }
  }
};

const emptyArrayDeclarationRule: NapiConfig = {
  rule: {
    pattern: {
      context: 'const $NAME = []',
      selector: 'variable_declarator'
    }
  }
};

const wrapperKinds = new Set<string>([
  'parenthesized_expression',
  'as_expression',
  'satisfies_expression',
  'non_null_expression'
]);

const primitiveLiteralKinds = new Set<string>([
  'number',
  'string',
  'true',
  'false',
  'null',
  'undefined'
]);

function unwrapExpression(node: SgNode): SgNode | null {
  let current: SgNode | null = node;
  while (current && wrapperKinds.has(String(current.kind()))) {
    current =
      current
        .children()
        .find(
          (child) => child.isNamed() && String(child.kind()) !== 'comment'
        ) ?? null;
  }
  return current;
}

function isPrimitiveLiteral(node: SgNode): boolean {
  const unwrapped = unwrapExpression(node);
  if (!unwrapped) return false;

  const kind = String(unwrapped.kind());
  if (primitiveLiteralKinds.has(kind)) return true;

  return (
    kind === 'template_string' &&
    !unwrapped
      .children()
      .some((child) => String(child.kind()) === 'template_substitution')
  );
}

// `fill()` evaluates its argument once and reuses the value across all slots,
// so only transform primitive literals, plain identifiers, and pure constant
// unary expressions.
function isConstantValue(node: SgNode): boolean {
  const unwrapped = unwrapExpression(node);
  if (!unwrapped) return false;

  const kind = String(unwrapped.kind());
  if (isPrimitiveLiteral(unwrapped) || kind === 'identifier') return true;

  if (kind === 'unary_expression') {
    const operator = unwrapped.field('operator')?.text();
    const arg = unwrapped.field('argument');
    const unwrappedArg = arg ? unwrapExpression(arg) : null;
    if (!operator || !unwrappedArg) return false;

    if (operator === '-' || operator === '+') {
      return (
        String(unwrappedArg.kind()) === 'number' &&
        !(operator === '+' && unwrappedArg.text().endsWith('n'))
      );
    }
    if (operator === '!' || operator === 'void') {
      return isPrimitiveLiteral(unwrappedArg);
    }
    if (operator === '~') {
      return String(unwrappedArg.kind()) === 'number';
    }
  }

  return false;
}

function transformArrayFrom(root: SgNode, matchedNodes?: SgNode[]): Edit[] {
  const edits: Edit[] = [];

  const arrayFromNodes = root.findAll(arrayFromRule);

  for (const node of arrayFromNodes) {
    const num = node.getMatch('NUM');
    const value = node.getMatch('VALUE');
    if (num && value && isConstantValue(value)) {
      matchedNodes?.push(node);
      const edit = node.replace(
        `Array.from({length: ${num.text()}}).fill(${value.text()})`
      );
      edits.push(edit);
    }
  }

  return edits;
}

function transformSpreadMap(root: SgNode, matchedNodes?: SgNode[]): Edit[] {
  const edits: Edit[] = [];

  const spreadMapNodes = root.findAll(spreadMapRule);

  for (const node of spreadMapNodes) {
    const num = node.getMatch('NUM');
    const value = node.getMatch('VALUE');
    if (num && value && isConstantValue(value)) {
      matchedNodes?.push(node);
      const edit = node.replace(`Array(${num.text()}).fill(${value.text()})`);
      edits.push(edit);
    }
  }

  return edits;
}

function transformArrayDeclarations(
  root: SgNode,
  matchedNodes?: SgNode[]
): Edit[] {
  const edits: Edit[] = [];

  const arrayDeclarations = root.findAll(arrayDeclarationRule);

  for (const declNode of arrayDeclarations) {
    const name = declNode.getMatch('NAME');
    const num = declNode.getMatch('NUM');
    if (!name || !num) continue;

    const arrayName = name.text();
    const arraySize = num.text();

    const forLoops = root.findAll({
      rule: {
        pattern: `for (let $INC = 0; $INC < ${arrayName}.length; $INC++) { ${arrayName}[$INC] = $VALUE; }`
      }
    });
    const forLoop = forLoops[0];

    if (forLoops.length !== 1 || !forLoop) {
      continue;
    }

    const inc = forLoop.getMatch('INC');
    const value = forLoop.getMatch('VALUE');
    if (!inc || !value || !isConstantValue(value)) continue;

    const incName = inc.text();
    const valueText = value.text();
    const arrayNameRegex = new RegExp(`\\b${arrayName}\\b`);
    const incNameRegex = new RegExp(`\\b${incName}\\b`);

    if (arrayNameRegex.test(valueText) || incNameRegex.test(valueText)) {
      continue;
    }

    matchedNodes?.push(declNode);
    const declEdit = declNode.replace(
      `${arrayName} = new Array(${arraySize}).fill(${valueText})`
    );
    edits.push(declEdit);

    const forLoopEdit = forLoop.replace('');
    edits.push(forLoopEdit);
  }

  return edits;
}

function transformEmptyArrayDeclarations(
  root: SgNode,
  matchedNodes?: SgNode[]
): Edit[] {
  const edits: Edit[] = [];

  const emptyArrayDeclarations = root.findAll(emptyArrayDeclarationRule);

  for (const declNode of emptyArrayDeclarations) {
    const name = declNode.getMatch('NAME');
    if (!name) continue;

    const arrayName = name.text();

    const forLoops = root.findAll({
      rule: {
        pattern: `for (let $INC = 0; $INC < $NUM; $INC++) { ${arrayName}.push($VALUE); }`
      }
    });
    const forLoop = forLoops[0];

    if (forLoops.length !== 1 || !forLoop) {
      continue;
    }

    const inc = forLoop.getMatch('INC');
    const num = forLoop.getMatch('NUM');
    const value = forLoop.getMatch('VALUE');
    if (!inc || !num || !value || !isConstantValue(value)) continue;

    const incName = inc.text();
    const valueText = value.text();
    const arrayNameRegex = new RegExp(`\\b${arrayName}\\b`);
    const incNameRegex = new RegExp(`\\b${incName}\\b`);

    if (arrayNameRegex.test(valueText) || incNameRegex.test(valueText)) {
      continue;
    }

    matchedNodes?.push(declNode);
    const declEdit = declNode.replace(
      `${arrayName} = Array(${num.text()}).fill(${valueText})`
    );
    edits.push(declEdit);

    const forLoopEdit = forLoop.replace('');
    edits.push(forLoopEdit);
  }

  return edits;
}

export const codemod: CodeMod = {
  test(options: Options): TestResult {
    const ast = parse(Lang.TypeScript, options.source);
    const root = ast.root();

    const matchedNodes: SgNode[] = [];
    if (matchedNodes.length === 0) transformArrayFrom(root, matchedNodes);
    if (matchedNodes.length === 0) transformSpreadMap(root, matchedNodes);
    if (matchedNodes.length === 0)
      transformArrayDeclarations(root, matchedNodes);
    if (matchedNodes.length === 0)
      transformEmptyArrayDeclarations(root, matchedNodes);
    const node = matchedNodes[0];
    return node
      ? {hasMatch: true, range: getRangeForNode(node)}
      : {hasMatch: false};
  },
  apply(options: Options): string {
    const ast = parse(Lang.TypeScript, options.source);
    const root = ast.root();

    const edits: Edit[] = [
      ...transformArrayFrom(root),
      ...transformSpreadMap(root),
      ...transformArrayDeclarations(root),
      ...transformEmptyArrayDeclarations(root)
    ];

    return root.commitEdits(edits);
  }
};
