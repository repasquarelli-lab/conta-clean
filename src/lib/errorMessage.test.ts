import { describe, expect, it } from 'vitest';
import { errorMessage } from './errorMessage';

describe('errorMessage', () => {
  it('preserves existing Error and API error messages', () => {
    expect(errorMessage(new Error('offline'), 'fallback')).toBe('offline');
    expect(errorMessage({ message: 'api error' }, 'fallback')).toBe('api error');
  });
  it.each([null, undefined, {}, {message: 1}, {message: ''}, 'raw string'])('uses fallback for unexpected error %j', value => {
    expect(errorMessage(value, 'fallback')).toBe('fallback');
  });
});
