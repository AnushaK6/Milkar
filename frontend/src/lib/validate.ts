// Quick checks run before anything is sent. The server runs the same checks
// (and SES email validation / Rekognition image moderation) — these just give
// instant, friendly feedback. Each returns an error message or null.

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,}$/i;

export const emailError = (v: string) =>
  !v.trim() ? 'Enter an email' : !EMAIL_RE.test(v.trim()) ? "That doesn't look like an email address" : null;

export const phoneError = (v?: string) => {
  const p = (v || '').trim();
  if (!p) return null; // optional
  const digits = p.replace(/\D/g, '');
  if (!/^\+?[\d\s\-()]+$/.test(p) || digits.length < 7 || digits.length > 15) return 'Enter a valid phone number, e.g. +91 98765 43210';
  return null;
};

export const nameError = (v: string, what = 'Name', min = 2) =>
  v.trim().length < min ? `${what} must be at least ${min} characters` : null;

/** Optional event budget in ₹: empty is fine, otherwise a sensible positive amount */
export const budgetError = (v: string | number | null | undefined) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return n > 0 && n <= 1e8 ? null : 'Budget must be an amount more than 0';
};

export const eventError = ({ name, startDate, endDate, budget }: { name: string; startDate: string; endDate?: string; budget?: string }) =>
  nameError(name, 'Event name') ||
  (!startDate ? 'Pick a start date' : null) ||
  (endDate && endDate < startDate ? "End date can't be before the start date" : null) ||
  budgetError(budget);

export const taskError = ({ title, peopleNeeded, deadline, originalDeadline }: { title: string; peopleNeeded: number; deadline?: string; originalDeadline?: string }) => {
  if (title.trim().length < 3) return 'Give the task a short title (at least 3 characters)';
  if (!Number.isInteger(peopleNeeded) || peopleNeeded < 1 || peopleNeeded > 50) return 'People needed must be between 1 and 50';
  if (deadline && deadline !== originalDeadline) {
    const t = new Date(deadline).getTime();
    if (Number.isNaN(t)) return 'Deadline is not a valid date/time';
    if (t < Date.now() - 60_000) return 'That deadline is already in the past';
  }
  return null;
};

export const MAX_AMOUNT = 1_000_000;
export const amountError = (v: number | string, { allowZero = false } = {}) => {
  const n = Number(v);
  if (v === '' || Number.isNaN(n)) return 'Enter an amount';
  if (allowZero ? n < 0 : n <= 0) return allowZero ? "Amount can't be negative" : 'Amount must be more than 0';
  if (n > MAX_AMOUNT) return 'That amount looks too large — check for extra zeros';
  return null;
};
