import {describe, it, expect} from 'vitest';
import {codemod} from './array-at.js';

describe('array-at', () => {
  it('should replace array length - 1 with at(-1)', () => {
    const source = `
      const lastItem = myArray[myArray.length - 1];
      const anotherLastItem = anotherArray[anotherArray.length - 1];
    `;
    const result = codemod.apply({source});
    expect(result).toMatchSnapshot();
  });

  it('should not change code without array length - 1 access', () => {
    const source = `
      const firstItem = myArray[0];
      const length = myArray.length;
    `;
    const result = codemod.apply({source});
    expect(result).toMatchSnapshot();
  });

  it.each([
    'arr[arr.length - 1] = 5;',
    'arr[arr.length - 1] += 5;',
    'arr[arr.length - 1] ??= 5;',
    'arr[arr.length - 1]++;',
    '--arr[arr.length - 1];',
    'delete arr[arr.length - 1];',
    '(arr[arr.length - 1] as any) = 5;',
    'arr[arr.length - 1]! = 5;',
    '[arr[arr.length - 1]] = [1];',
    '[arr[arr.length - 1] = 2] = [1];',
    '[...arr[arr.length - 1]] = [1];',
    '({a: arr[arr.length - 1]} = obj);',
    'for (arr[arr.length - 1] of items) {}'
  ])('should skip assignment targets: %s', (source) => {
    expect(codemod.apply({source})).toBe(source);
    expect(codemod.test({source}).hasMatch).toBe(false);
  });

  it.each([
    ['arr[arr.length - 1].a = 5;', 'arr.at(-1).a = 5;'],
    ['delete arr[arr.length - 1].a;', 'delete arr.at(-1).a;'],
    ['typeof arr[arr.length - 1];', 'typeof arr.at(-1);'],
    ['x = arr[arr.length - 1];', 'x = arr.at(-1);'],
    ['[x = arr[arr.length - 1]] = [];', '[x = arr.at(-1)] = [];'],
    ['for (x of arr[arr.length - 1]) {}', 'for (x of arr.at(-1)) {}']
  ])('should still replace reads: %s', (source, expected) => {
    expect(codemod.apply({source})).toBe(expected);
    expect(codemod.test({source}).hasMatch).toBe(true);
  });

  describe('test', () => {
    it('should detect array length - 1 access', () => {
      const source = `
        const lastItem = myArray[myArray.length - 1];
      `;
      expect(codemod.test({source}).hasMatch).toBe(true);
    });

    it('should not detect when there is no array length - 1 access', () => {
      const source = `
        const firstItem = myArray[0];
      `;
      expect(codemod.test({source}).hasMatch).toBe(false);
    });
  });
});
