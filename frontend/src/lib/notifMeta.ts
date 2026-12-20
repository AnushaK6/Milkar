import { Bell, UserPlus, UserMinus, Mail, ClipboardCheck, Wallet, PartyPopper, AlarmClock, Crown, Trash2 } from 'lucide-react';
import type { Notification } from './types';

export const iconFor = (type: string) => {
  if (/OWNERSHIP/.test(type)) return Crown;
  if (/DELETED/.test(type)) return Trash2;
  if (/INVITE/.test(type)) return Mail;
  if (/JOIN|PROMOTED/.test(type)) return UserPlus;
  if (/REMOVED|LEFT/.test(type)) return UserMinus;
  if (/EXPENSE|SETTLE|BUDGET/.test(type)) return Wallet;
  if (/ENDED/.test(type)) return PartyPopper;
  if (/DEADLINE|REMINDER|LATE|OVERDUE|ESCALATED|APPROACHING/.test(type)) return AlarmClock;
  if (/TASK|REVIEW|DONE|CLAIM|FIXING|HELP/.test(type)) return ClipboardCheck;
  return Bell;
};

/** Notifications that ask *you* to do something (answer, approve, review, fix, pay). */
export const ACTION_TYPES = new Set([
  'EVENT_INVITE', 'JOIN_REQUEST', 'TASK_DONE', 'EXPENSE_REQUEST', 'NEEDS_FIXING',
  'HELP_REQUESTED', 'TASK_OVERDUE', 'TASK_ESCALATED', 'SETTLE_REMINDER', 'TASK_DEADLINE_REMINDER',
  'TASK_UNCLAIMED_REMINDER',
]);

/** Decisions only you can make: these stay unread until you act, even once seen. */
export const DECISION_TYPES = new Set(['EVENT_INVITE', 'JOIN_REQUEST', 'EXPENSE_REQUEST', 'TASK_DONE', 'NEEDS_FIXING']);

/** Where tapping a notification should take you. */
export const notifTarget = (n: Notification, eventId?: string): string | null => {
  const taskId = n.metadata?.taskId as string | undefined;
  const ev = n.eventId || eventId;
  if (n.type === 'EVENT_DELETED') return null;
  if (n.type === 'EVENT_ENDED' && ev) return `/events/${ev}/summary`;
  if (taskId) return `/tasks/${taskId}`;
  if (/JOIN_REQUEST|MEMBER_LEFT|MEMBER_REMOVED|INVITE_ACCEPTED|INVITE_DECLINED/.test(n.type) && ev) return `/events/${ev}/people`;
  if (/EXPENSE|SETTLE|BUDGET/.test(n.type) && ev) return `/events/${ev}/money`;
  if (ev) return `/events/${ev}`;
  return null;
};
