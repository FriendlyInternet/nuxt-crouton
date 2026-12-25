/** Today's date written out in full for a locale, e.g. "vendredi 25 décembre 2026" (#5724). */
export function formatTodayDate(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'full' }).format(date)
}
