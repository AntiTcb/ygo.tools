import { describe, expect, it } from 'vitest';
import { bumpVersion } from './appVersion';

describe('bumpVersion', () => {
  it.each([
    ['0.8.0', [], '0.8.0'],
    ['0.8.0', ['fix(deps): a', 'chore: b', 'not conventional'], '0.8.3'],
    ['0.8.3', ['feat(search): a', 'fix: b'], '0.9.1'],
    ['0.8.3', ['fix: a', 'feat: b'], '0.9.0'],
    ['0.8.3', ['feat!: a'], '0.9.0'],
    ['1.2.3', ['fix(api)!: a', 'fix: b'], '2.0.1'],
    ['0.8.0', ['feature work: a'], '0.8.1'],
  ])('%s + %j = %s', (base, subjects, expected) => {
    expect(bumpVersion(base, subjects)).toBe(expected);
  });
});
