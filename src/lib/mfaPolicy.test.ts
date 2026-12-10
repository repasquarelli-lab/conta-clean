import { describe, expect, it } from 'vitest';
import { canGenerateRecoveryCodes } from '../../supabase/functions/_shared/mfa-policy';

const payload = (claims: Record<string, unknown>) =>
  'fixture.' + btoa(JSON.stringify(claims)).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_') + '.fixture';

describe('MFA recovery generation policy after server authentication', () => {
  const claims = { sub: 'fixture-user', role: 'authenticated', aal: 'aal2' };
  it('accepts matching AAL2 assurance', () => {
    expect(canGenerateRecoveryCodes(payload(claims), 'fixture-user')).toBe(true);
  });
  it.each([
    { ...claims, aal: 'aal1' },
    { ...claims, aal: undefined },
    { ...claims, sub: 'different-user' },
    { ...claims, role: 'anon' },
  ])('rejects insufficient or mismatched assurance: %j', (value) => {
    expect(canGenerateRecoveryCodes(payload(value), 'fixture-user')).toBe(false);
  });
  it('rejects malformed or absent tokens', () => {
    expect(canGenerateRecoveryCodes('', 'fixture-user')).toBe(false);
    expect(canGenerateRecoveryCodes('a.b.c', 'fixture-user')).toBe(false);
  });
});
