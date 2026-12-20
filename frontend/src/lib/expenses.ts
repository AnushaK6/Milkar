import type { Expense } from './types';

/** Where an expense is in its lifecycle, for list filters. */
export const expenseStage = (e: Expense) => {
  if (e.status === 'pending') return 'pending';
  if (e.status === 'declined') return 'declined';
  if (e.status === 'settled') return 'settled';
  return e.amountSpent != null ? 'to_settle' : 'awaiting_spend';
};
export const expenseFlagged = (e: Expense) => !!(e.overspent || e.duplicateFlag || e.receiptMismatch || e.approvedOverBudget || e.spentOverBudget);

