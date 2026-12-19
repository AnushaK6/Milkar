// Local-time helpers: convert ISO timestamps <-> <input type="datetime-local">
// values WITHOUT passing through toISOString(), which shifts by the UTC offset
// (e.g. −5:30 for IST) and makes prefilled deadlines drift by exactly that.
export function toLocalInputValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Parse a datetime-local string as LOCAL time (new Date('YYYY-MM-DDTHH:mm')
// does exactly that) and only then serialize.
export function fromLocalInputValue(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}
