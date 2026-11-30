import { describe, it, expect } from 'vitest';
import { toAutoFillPayload } from '../../../src/background/autoFill';
import type { FillResolution } from '../../../src/shared/services/autoFillService';
import type { AccountMatch } from '../../../src/shared/types/messages';

function match(id: string): AccountMatch {
  return {
    systemId: 'sys-1',
    systemName: '示例系统',
    account: {
      id,
      systemId: 'sys-1',
      role: 'admin',
      username: id,
      password: { __encrypted: false, value: 'pwd' },
      plainPassword: 'pwd',
      isDefault: true,
      createdAt: 0,
      updatedAt: 0,
    },
  };
}

describe('toAutoFillPayload', () => {
  it('returns null when nothing matches', () => {
    expect(toAutoFillPayload({ autoFill: null, picker: [] })).toBeNull();
  });

  it('carries only the account for a single unambiguous account', () => {
    const account = match('admin');
    const payload = toAutoFillPayload({ autoFill: account, picker: [] });
    expect(payload).toEqual({ account });
    expect('picker' in payload!).toBe(false);
  });

  it('carries both the default account and the picker for multiple accounts', () => {
    const account = match('admin');
    const other = match('guest');
    const resolution: FillResolution = { autoFill: account, picker: [account, other] };
    expect(toAutoFillPayload(resolution)).toEqual({ account, picker: [account, other] });
  });

  it('carries the target document URL so the content script can reject stale fills', () => {
    const account = match('admin');
    const payload = toAutoFillPayload({ autoFill: account, picker: [] }, 'http://127.0.0.1:3000/login');
    expect(payload).toEqual({ account, targetUrl: 'http://127.0.0.1:3000/login' });
  });

  it('carries only the picker when the system cannot be decided', () => {
    const account = match('admin');
    expect(toAutoFillPayload({ autoFill: null, picker: [account] })).toEqual({ picker: [account] });
  });
});
