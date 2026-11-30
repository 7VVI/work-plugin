import { describe, it, expect } from 'vitest';
import { sortCandidates } from '../../../src/content/autofillController';
import type { AccountMatch } from '../../../src/shared/types/messages';

function match(id: string, options: { isDefault?: boolean; createdAt?: number } = {}): AccountMatch {
  return {
    systemId: 'sys-1',
    systemName: '示例系统',
    account: {
      id,
      systemId: 'sys-1',
      role: 'admin',
      username: id,
      password: { __encrypted: false, value: `${id}-pwd` },
      plainPassword: `${id}-pwd`,
      isDefault: options.isDefault ?? false,
      createdAt: options.createdAt ?? 0,
      updatedAt: 0,
    },
  };
}

describe('sortCandidates', () => {
  it('puts the most recently used account first', () => {
    const accounts = [match('a', { isDefault: true }), match('b'), match('c')];
    expect(sortCandidates(accounts, 'c').map(m => m.account.id)).toEqual(['c', 'a', 'b']);
  });

  it('falls back to default account and creation time', () => {
    const accounts = [match('late', { createdAt: 200 }), match('admin', { isDefault: true, createdAt: 100 }), match('early', { createdAt: 50 })];
    expect(sortCandidates(accounts, null).map(m => m.account.id)).toEqual(['admin', 'early', 'late']);
  });

  it('does not mutate the input array', () => {
    const accounts = [match('a'), match('b')];
    sortCandidates(accounts, 'b');
    expect(accounts.map(m => m.account.id)).toEqual(['a', 'b']);
  });
});
