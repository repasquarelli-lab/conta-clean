/** Extract an existing error message without assuming the thrown value's shape. */
export function errorMessage(value: unknown, fallback: string): string {
  if (value && typeof value === 'object' && 'message' in value &&
      typeof value.message === 'string' && value.message.length > 0) return value.message;
  return fallback;
}
