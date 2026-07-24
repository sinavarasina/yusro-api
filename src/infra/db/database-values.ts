export type DatabaseInteger = number | string | bigint;

export function toSafeInteger(value: DatabaseInteger, field: string): number {
  if (typeof value === 'string' && !/^-?\d+$/.test(value)) {
    throw new TypeError(`Database field ${field} is not a safe integer.`);
  }

  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new TypeError(`Database field ${field} is not a safe integer.`);
  }
  return parsed;
}

export function toSqlNullable<T>(value: T | undefined): T | null {
  return value === undefined ? null : value;
}
