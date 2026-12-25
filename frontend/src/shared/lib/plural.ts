/** The Russian plural, as one rule in one place.
 *
 * Three forms, chosen by the last digits: «1 дуэль», «2 дуэли», «5 дуэлей».
 * The 11–14 band is the trap — they end in 1, 2, 3, 4 and take the third
 * form anyway, which is why 11 is checked before the last digit is.
 *
 * Cases other than the nominative collapse: «в 1 теме», «в 2 темах», «в 11
 * темах» — pass the same word for `few` and `many` and the rule still
 * holds. */
export function plural(count: number, one: string, few: string, many: string): string {
  const teens = Math.abs(count) % 100;
  const last = Math.abs(count) % 10;
  if (teens >= 11 && teens <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}
