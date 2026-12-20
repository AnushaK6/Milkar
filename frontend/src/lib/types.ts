export type Role = 'creator' | 'admin' | 'member';
export type TaskStatus = 'open' | 'claimed' | 'done' | 'approved' | 'help_requested' | 'cancelled' | 'needs_fixing' | 'escalated';
export type Priority = 'high' | 'medium' | 'low';
export type ProofType = 'none' | 'note' | 'voice' | 'photo';
export type ExpenseStatus = 'pending' | 'approved' | 'approved_different' | 'declined' | 'settled';

export interface User {
  userId: string;
  email: string;
  name: string;
  phone?: string;
  preferredLanguage: string;
  phoneVisibility: 'admins' | 'all' | 'none';
  kudosCount?: number;
  notifPrefs?: { emailEnabled?: boolean; reminderEnabled?: boolean };
}

export interface Event {
  eventId: string;
  name: string;
  date: string;
  startDate?: string;
  endDate?: string;
  place: string;
  description?: string;
  inviteCode: string;
  invitedEmails?: string[];
  status: 'active' | 'ended';
  budget?: number | null;
  theme?: string;
  createdBy: string;
  createdAt: string;
  role?: Role;
  memberStatus?: 'approved' | 'pending' | 'invited' | null | string;
  /** true when the viewer isn't an approved member: only public details are sent */
  preview?: boolean;
  invitedByName?: string;
  invitedAt?: string;
}

export interface Member {
  userId: string;
  name: string;
  email: string;
  phone?: string;
  preferredLanguage?: string;
  role: Role;
  /** removed / left people are kept so their past work still has a name */
  status: 'pending' | 'approved' | 'invited' | 'removed' | 'left';
  joinedAt?: string;
  requestedAt?: string;
  invitedAt?: string;
  invitedByName?: string;
  leftAt?: string;
  /** they deleted their Milkar account; kept so their past work has a name */
  accountDeleted?: boolean;
}

export interface Task {
  taskId: string;
  eventId: string;
  title: string;
  description: string;
  displayTitle?: string;
  displayDescription?: string;
  priority: Priority;
  deadline?: string;
  location?: string;
  peopleNeeded: number;
  proofType: ProofType;
  status: TaskStatus;
  claimedCount: number;
  claimedBy: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  translations?: Record<string, { title: string; description: string }>;
  proof?: { note?: string; displayNote?: string; voiceNoteUrl?: string; photoUrl?: string; fileUrl?: string; transcript?: string; displayTranscript?: string; voiceGender?: 'male' | 'female' };
  comments?: Comment[];
  photoFlagged?: boolean;
  helpRequest?: { requestedBy: string; reason: string; additionalPeople: number; requestedAt?: string; fulfilledAt?: string };
  kudosNote?: string;
  sourceLanguage?: string;
  viewerLanguage?: string;
  isFollowUp?: boolean;
  parentTaskId?: string;
  kudos?: boolean;
  editHistory?: Array<{ editedBy: string; editedAt: string; changes: Record<string, unknown> }>;
}

export interface Comment {
  commentId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
  editedAt?: string;
  editedBy?: string;
  displayText?: string;
  attachments?: Array<{ fileUrl: string; fileName?: string; kind: string; transcript?: string; displayTranscript?: string; voiceGender?: 'male' | 'female' }>;
  voiceGender?: 'male' | 'female';
}

export interface Notification {
  updateId: string;
  userId?: string;
  eventId?: string;
  type: string;
  message?: string;
  text?: string;
  read: boolean;
  createdAt: string;
  metadata?: Record<string, unknown>;
  pinned?: boolean;
  userName?: string;
  displayText?: string;
  displayMessage?: string;
  attachments?: Array<{ fileUrl: string; fileName?: string; kind: string; transcript?: string; displayTranscript?: string; voiceGender?: 'male' | 'female' }>;
  voiceGender?: 'male' | 'female';
}

export interface Expense {
  expenseId: string;
  taskId: string;
  eventId: string;
  requestedBy: string;
  requesterName?: string;
  taskTitle?: string;
  canApprove?: boolean;
  amount: number;
  reason: string;
  status: ExpenseStatus;
  approvedAmount?: number;
  approvalReason?: string;
  advanceGiven?: number;
  advanceMethod?: string;
  amountSpent?: number;
  spendNote?: string;
  receiptUrl?: string;
  receiptTotal?: number | null;
  receiptMismatch?: boolean;
  overspent?: boolean;
  duplicateFlag?: boolean;
  /** Approving it took the event's approved money over the budget */
  approvedOverBudget?: boolean;
  /** Logging this spend took the event's total spending over the budget */
  spentOverBudget?: boolean;
  /** The event budget, and how much of it is left for this request (approvers only) */
  budget?: number | null;
  budgetLeft?: number | null;
  balance?: number;
  createdAt: string;
  settledAt?: string;
  settledAmount?: number;
  settleDirection?: 'org_pays_helper' | 'helper_returns' | 'even';
  paymentMethod?: string;
  paymentRef?: string;
  editHistory?: Array<{ action: string; by: string; at: string; [k: string]: unknown }>;
}

export interface AISuggestion {
  title: string;
  description: string;
  priority: Priority;
  deadline?: string;
  location?: string;
  peopleNeeded: number;
  proofType: ProofType;
  confidence: 'high' | 'medium' | 'low';
}
