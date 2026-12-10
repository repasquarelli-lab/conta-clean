export function assuranceDecision(value: unknown): 'required' | 'ok' | 'error' {
  if (!value || typeof value !== 'object') return 'error';
  const { currentLevel, nextLevel } = value as Record<string, unknown>;
  if ((currentLevel !== 'aal1' && currentLevel !== 'aal2') ||
      (nextLevel !== 'aal1' && nextLevel !== 'aal2')) return 'error';
  return currentLevel === 'aal1' && nextLevel === 'aal2' ? 'required' : 'ok';
}
