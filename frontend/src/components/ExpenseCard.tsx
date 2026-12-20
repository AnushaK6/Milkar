import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle, XCircle, AlertTriangle, Receipt, HandCoins, ChevronDown, ChevronUp, Pencil, IndianRupee } from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { amountError, MAX_AMOUNT } from '../lib/validate';
import { api } from '../lib/api';
import type { Expense } from '../lib/types';
import { AttachmentPicker, type Attachment } from './AttachmentPicker';
import { MediaPreview } from './MediaPreview';
import { expenseFlagged } from '../lib/expenses';
import { PersonName } from './PersonSheet';

const rupees = (n?: number | null) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const METHODS = ['UPI', 'Cash', 'Bank transfer'];

const STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Awaiting approval', cls: 'bg-amber-100 text-amber-700' },
  approved: { label: 'Approved', cls: 'bg-sky-100 text-sky-700' },
  approved_different: { label: 'Approved (changed)', cls: 'bg-sky-100 text-sky-700' },
  declined: { label: 'Declined', cls: 'bg-rose-100 text-rose-700' },
  settled: { label: 'Settled', cls: 'bg-emerald-100 text-emerald-700' },
};

const ACTION_LABEL: Record<string, string> = {
  approved: 'Approved', approved_different: 'Approved a different amount', declined: 'Declined',
  advance: 'Advance given', spend_logged: 'Spend logged', spend_edited: 'Spend changed', logged: 'Spend logged', settled: 'Settled',
};

interface Props {
  expense: Expense;
  myUserId?: string;
  canApprove: boolean;
  nameOf?: (userId: string) => string;
  onChanged: () => void;
  showTask?: boolean;
  onOpenTask?: () => void;
}

type Panel = null | 'different' | 'decline' | 'log' | 'settle';

export function ExpenseCard({ expense: e, myUserId, canApprove, nameOf, onChanged, showTask, onOpenTask }: Props) {
  const [panel, setPanel] = useState<Panel>(null);
  const [amount, setAmount] = useState('');
  const [text, setText] = useState('');
  const [method, setMethod] = useState('UPI');
  const [receipt, setReceipt] = useState<Attachment[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const mine = e.requestedBy === myUserId;
  const approved = e.status === 'approved' || e.status === 'approved_different';
  const cap = e.approvedAmount ?? e.amount;
  // Advances are no longer offered in the UI; older records that have one are
  // still netted off so settle amounts stay correct.
  const advance = e.advanceGiven || 0;
  const spent = e.amountSpent;
  const spentNum = panel === 'settle' && spent == null ? Number(amount) || 0 : spent ?? 0;
  const net = spentNum - advance;
  const st = STATUS_STYLE[e.status] || STATUS_STYLE.pending;
  const who = e.requesterName || nameOf?.(e.requestedBy) || 'Member';

  const open = (p: Panel, preset = '') => { setPanel(panel === p ? null : p); setAmount(preset); setText(''); setReceipt([]); };
  const done = (msg: string) => { toast.success(msg); setPanel(null); onChanged(); };

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => api.post(`/expenses/${e.expenseId}/${path}`, body),
    onError: (err: Error) => toast.error(err.message),
  });
  const run = (path: string, body: unknown, msg: string) => act.mutate({ path, body }, { onSuccess: () => done(msg) });

  return (
    <div className={`card p-4 ring-1 ${expenseFlagged(e) ? 'ring-orange-200' : 'ring-gray-100'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">{e.reason}</p>
          <p className="text-xs text-gray-500 mt-0.5">
            <PersonName userId={e.requestedBy} name={who} eventId={e.eventId} className="text-gray-700" />{showTask && e.taskTitle ? <> · <button onClick={onOpenTask} className="text-indigo-600 hover:underline">{e.taskTitle}</button></> : null} · {format(new Date(e.createdAt), 'dd MMM')}
          </p>
        </div>
        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${st.cls}`}>{st.label}</span>
      </div>

      {/* Amount ladder: requested → approved → spent */}
      <div className="grid grid-cols-3 gap-1.5 mt-3 text-center">
        {[
          { l: 'Asked', v: rupees(e.amount) },
          { l: 'Approved', v: e.status === 'pending' ? '—' : e.status === 'declined' ? '✕' : rupees(cap), hl: e.status === 'approved_different' },
          { l: 'Spent', v: spent != null ? rupees(spent) : '—', warn: e.overspent },
        ].map((x) => (
          <div key={x.l} className={`rounded-lg py-1.5 ${x.warn ? 'bg-orange-50 text-orange-700' : x.hl ? 'bg-sky-50 text-sky-700' : 'bg-gray-50 text-gray-800'}`}>
            <p className="text-sm font-semibold tabular-nums">{x.v}</p>
            <p className="text-[10px] text-gray-500">{x.l}</p>
          </div>
        ))}
      </div>

      {e.status !== 'settled' && e.status !== 'declined' && (e.balance ?? 0) !== 0 && (
        <p className={`mt-2 text-xs font-medium ${(e.balance ?? 0) > 0 ? 'text-rose-600' : 'text-amber-700'}`}>
          {(e.balance ?? 0) > 0 ? `${mine ? 'You are' : `${who} is`} owed ${rupees(e.balance)}` : `${mine ? 'You hold' : `${who} holds`} ${rupees(-(e.balance ?? 0))} unused advance`}
        </p>
      )}
      {e.status === 'settled' && (
        <p className="mt-2 text-xs text-emerald-700">
          ✓ {e.settleDirection === 'helper_returns' ? `${rupees(e.settledAmount)} returned` : e.settleDirection === 'even' ? 'Advance matched spend' : `${rupees(e.settledAmount ?? e.amountSpent)} paid back`}
          {e.paymentMethod ? ` via ${e.paymentMethod}` : ''}{e.paymentRef ? ` (${e.paymentRef})` : ''}{e.settledAt ? ` · ${format(new Date(e.settledAt), 'dd MMM')}` : ''}
        </p>
      )}
      {e.approvalReason && <p className="mt-1 text-xs text-gray-500">Note from approver: “{e.approvalReason}”</p>}
      {e.spendNote && <p className="mt-1 text-xs text-gray-500">Spend note: “{e.spendNote}”</p>}

      {expenseFlagged(e) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {e.overspent && <span className="flex items-center gap-1 text-[11px] bg-orange-50 text-orange-700 px-2 py-0.5 rounded-full"><AlertTriangle size={11} /> Over approved amount</span>}
          {e.duplicateFlag && <span className="flex items-center gap-1 text-[11px] bg-orange-50 text-orange-700 px-2 py-0.5 rounded-full"><AlertTriangle size={11} /> Receipt used before</span>}
          {e.receiptMismatch && <span className="flex items-center gap-1 text-[11px] bg-orange-50 text-orange-700 px-2 py-0.5 rounded-full"><AlertTriangle size={11} /> Receipt says {rupees(e.receiptTotal)}</span>}
          {(e.approvedOverBudget || e.spentOverBudget) && <span className="flex items-center gap-1 text-[11px] bg-orange-50 text-orange-700 px-2 py-0.5 rounded-full"><AlertTriangle size={11} /> Over event budget</span>}
        </div>
      )}
      {e.receiptUrl && <div className="mt-2 w-28"><MediaPreview fileUrl={e.receiptUrl} fileName="Receipt" /></div>}

      {/* Event budget, for whoever approves this request */}
      {canApprove && e.status === 'pending' && e.budgetLeft != null && (
        e.amount > e.budgetLeft
          ? <p className="mt-2 text-xs font-medium text-orange-700 bg-orange-50 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5"><AlertTriangle size={12} className="flex-shrink-0" /> Approving {rupees(e.amount)} goes {rupees(e.amount - e.budgetLeft)} over the event budget ({rupees(Math.max(0, e.budgetLeft))} of {rupees(e.budget)} left)</p>
          : <p className="mt-2 text-xs text-gray-500">{rupees(e.budgetLeft)} of the {rupees(e.budget)} event budget left</p>
      )}

      {/* Actions */}
      <div className="mt-3 flex flex-wrap gap-2">
        {canApprove && e.status === 'pending' && (<>
          <button onClick={() => run('approve', { verdict: 'approved' }, 'Approved')} disabled={act.isPending}
            className="flex-1 min-w-[6rem] bg-emerald-600 hover:bg-emerald-700 text-white text-sm py-2 rounded-xl flex items-center justify-center gap-1"><CheckCircle size={14} /> Approve</button>
          <button onClick={() => open('different', String(e.amount))}
            className="flex-1 min-w-[6rem] border border-sky-200 text-sky-700 text-sm py-2 rounded-xl">Different amount</button>
          <button onClick={() => open('decline')}
            className="flex-1 min-w-[6rem] border border-rose-200 text-rose-600 text-sm py-2 rounded-xl flex items-center justify-center gap-1"><XCircle size={14} /> Decline</button>
        </>)}
        {mine && (approved || e.status === 'pending') && (
          <button onClick={() => open('log', spent != null ? String(spent) : '')} className="flex-1 border border-indigo-200 text-indigo-700 text-sm py-2 rounded-xl flex items-center justify-center gap-1.5">
            {spent != null ? <><Pencil size={13} /> Edit spend</> : <><Receipt size={14} /> Log spend</>}
          </button>
        )}
        {canApprove && approved && (
          <button onClick={() => open('settle')} className="flex-1 bg-gray-900 hover:bg-black text-white text-sm py-2 rounded-xl flex items-center justify-center gap-1.5"><HandCoins size={14} /> Settle up</button>
        )}
      </div>

      {panel === 'different' && (
        <div className="mt-3 space-y-2 bg-sky-50 rounded-xl p-3">
          <AmountInput value={amount} onChange={setAmount} placeholder="Approved amount" />
          {e.budgetLeft != null && Number(amount) > e.budgetLeft && <p className="text-xs text-orange-700">That's {rupees(Number(amount) - e.budgetLeft)} over the event budget ({rupees(Math.max(0, e.budgetLeft))} left). It will be flagged.</p>}
          <input className="input" placeholder="Why (optional)" value={text} onChange={(x) => setText(x.target.value)} />
          <button disabled={act.isPending || !(Number(amount) > 0)} onClick={() => run('approve', { verdict: 'approved_different', approvedAmount: Number(amount), reason: text }, `Approved ${rupees(Number(amount))}`)} className="btn-primary w-full !py-2.5">Approve {amount ? rupees(Number(amount)) : ''}</button>
        </div>
      )}
      {panel === 'decline' && (
        <div className="mt-3 space-y-2 bg-rose-50 rounded-xl p-3">
          <input className="input" placeholder="Reason (required)" value={text} onChange={(x) => setText(x.target.value)} />
          <button disabled={act.isPending || !text.trim()} onClick={() => run('approve', { verdict: 'declined', reason: text }, 'Declined')} className="w-full bg-rose-600 text-white rounded-xl py-2.5 text-sm font-medium disabled:opacity-50">Decline request</button>
        </div>
      )}
      {panel === 'log' && (
        <div className="mt-3 space-y-2 bg-indigo-50/60 rounded-xl p-3">
          <AmountInput value={amount} onChange={setAmount} placeholder="Amount actually spent" />
          {Number(amount) > cap && e.status !== 'pending' && <p className="text-xs text-orange-600">That's more than the approved {rupees(cap)}. It will be flagged for the approver.</p>}
          <input className="input" placeholder='Note, e.g. "no bill from the flower stall"' value={text} onChange={(x) => setText(x.target.value)} />
          <AttachmentPicker eventId={e.eventId} taskId={e.taskId} value={receipt} onChange={setReceipt} kinds={['photo', 'file']} />
          <button disabled={act.isPending || amount === '' || !(Number(amount) >= 0)}
            onClick={() => run('log', { amountSpent: Number(amount), note: text, receiptUrl: receipt[0]?.fileUrl, receiptKey: receipt[0]?.key }, 'Spend logged')}
            className="btn-primary w-full !py-2.5">Save spend</button>
        </div>
      )}
      {panel === 'settle' && (
        <div className="mt-3 space-y-2 bg-gray-50 rounded-xl p-3">
          {spent == null && (<>
            <p className="text-xs text-gray-500">No spend logged yet. Confirm the amount spent (e.g. they told you there was no bill):</p>
            <AmountInput value={amount} onChange={setAmount} placeholder="Amount spent" />
          </>)}
          <div className="rounded-lg bg-white ring-1 ring-gray-100 p-3 text-sm">
            <div className="flex justify-between text-gray-500"><span>Spent</span><span>{rupees(spentNum)}</span></div>
            {advance > 0 && <div className="flex justify-between text-gray-500"><span>− Advance given earlier</span><span>{rupees(advance)}</span></div>}
            <div className="flex justify-between font-semibold mt-1 pt-1 border-t border-gray-100">
              <span>{net > 0 ? `Pay ${who}` : net < 0 ? `${who} returns` : 'Nothing to transfer'}</span>
              <span className={net > 0 ? 'text-rose-600' : net < 0 ? 'text-amber-700' : 'text-emerald-600'}>{rupees(Math.abs(net))}</span>
            </div>
          </div>
          <MethodPicker value={method} onChange={setMethod} />
          <input className="input" placeholder="UPI ref / note (optional)" value={text} onChange={(x) => setText(x.target.value)} />
          <button disabled={act.isPending || (spent == null && !(Number(amount) >= 0 && amount !== ''))}
            onClick={() => run('settle', { method, reference: text, amountSpent: spent == null ? Number(amount) : undefined }, 'Marked as settled')}
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl py-2.5 text-sm font-medium disabled:opacity-50">Mark settled</button>
        </div>
      )}

      {(e.editHistory?.length ?? 0) > 0 && (
        <div className="mt-3 border-t border-gray-50 pt-2">
          <button onClick={() => setShowHistory((v) => !v)} className="text-[11px] text-gray-400 flex items-center gap-1">
            Audit trail ({e.editHistory!.length}) {showHistory ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
          {showHistory && (
            <ol className="mt-2 space-y-1">
              {e.editHistory!.map((h, i) => (
                <li key={i} className="text-[11px] text-gray-500 flex gap-2">
                  <span className="text-gray-400 tabular-nums w-24 flex-shrink-0">{format(new Date(h.at), 'dd MMM, h:mm a')}</span>
                  <span>
                    <b className="font-medium text-gray-600">{nameOf?.(h.by) || (h.by === myUserId ? 'You' : 'Someone')}</b>{' '}
                    {(ACTION_LABEL[h.action] || h.action).toLowerCase()}
                    {h.approvedAmount != null && ` ${rupees(h.approvedAmount as number)}`}
                    {h.amount != null && ` ${rupees(h.amount as number)}`}
                    {h.amountSpent != null && ` ${rupees(h.amountSpent as number)}`}
                    {h.previous != null && ` (was ${rupees(h.previous as number)})`}
                    {h.method ? ` · ${h.method as string}` : ''}
                    {h.reason ? ` — “${h.reason as string}”` : ''}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

function AmountInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative">
      <IndianRupee size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
      <input className="input !pl-8" type="number" inputMode="decimal" min={0} max={MAX_AMOUNT} placeholder={placeholder} value={value} onChange={(x) => onChange(x.target.value)} />
      {value !== '' && amountError(value, { allowZero: true }) && <p className="text-xs text-red-600 mt-1">{amountError(value, { allowZero: true })}</p>}
    </div>
  );
}

function MethodPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex gap-1.5">
      {METHODS.map((m) => (
        <button key={m} type="button" onClick={() => onChange(m)}
          className={`flex-1 text-xs py-1.5 rounded-full border ${value === m ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200'}`}>{m}</button>
      ))}
    </div>
  );
}
