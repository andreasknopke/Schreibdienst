/**
 * Umwandlung arabischer Zahlen in römische Zahlen (1–3999).
 *
 * Wird für den Diktatbefehl „römisch/röhmisch <Zahl>“ verwendet,
 * z. B. „röhmisch neun“ → „IX“.
 */

const ROMAN_NUMERALS: ReadonlyArray<[number, string]> = [
  [1000, 'M'],
  [900, 'CM'],
  [500, 'D'],
  [400, 'CD'],
  [100, 'C'],
  [90, 'XC'],
  [50, 'L'],
  [40, 'XL'],
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I'],
];

export function toRomanNumeral(value: number): string | null {
  if (!Number.isInteger(value) || value < 1 || value > 3999) return null;

  let remaining = value;
  let result = '';
  for (const [arabic, roman] of ROMAN_NUMERALS) {
    while (remaining >= arabic) {
      result += roman;
      remaining -= arabic;
    }
  }
  return result;
}
