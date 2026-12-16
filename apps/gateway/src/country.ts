const UNKNOWN = new Set(['XX', 'T1']);

export const countryFrom = (header: string | undefined): string | null => {
  const value = header?.trim().toUpperCase();
  if (!value || UNKNOWN.has(value) || !/^[A-Z]{2}$/.test(value)) return null;
  return value;
};
