import { ValidationError } from '@neqtra/shared';

/** A filter from the query string. Empty or ALL means no filter; an unknown value is refused. */
export function enumFilter<T extends string>(
  name: string,
  allowed: Record<string, T>,
  raw: unknown
): T | undefined {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || value === 'ALL') return undefined;
  if (!Object.hasOwn(allowed, value)) throw new ValidationError(`Unknown ${name}: ${value.slice(0, 40)}`);
  return allowed[value];
}
