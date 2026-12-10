import { describe, expect, it } from 'vitest';
import { assuranceDecision } from './assuranceDecision';

describe('session assurance', () => {
  it('requires a verified factor when the session is only aal1', () => {
    expect(assuranceDecision({ currentLevel: 'aal1', nextLevel: 'aal2' })).toBe('required');
  });
  it('accepts confirmed levels', () => {
    expect(assuranceDecision({ currentLevel: 'aal1', nextLevel: 'aal1' })).toBe('ok');
    expect(assuranceDecision({ currentLevel: 'aal2', nextLevel: 'aal2' })).toBe('ok');
  });
  it.each([null, {}, { currentLevel: null, nextLevel: 'aal2' }, { currentLevel: 'aal1', nextLevel: null }, { currentLevel: 'unknown', nextLevel: 'aal1' }])('does not accept unavailable or unexpected assurance %j', value => {
    expect(assuranceDecision(value)).toBe('error');
  });
});
