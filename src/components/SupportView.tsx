import React, { useCallback, useEffect, useState } from 'react';
import {
  LifeBuoy,
  Lock,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
} from 'lucide-react';
import {
  SheetUser,
  SupportListResponse,
  SupportTicketItem,
  SupportTicketStatus,
} from '../types';
import {
  apiCreateSupportTicket,
  apiGetSupportTickets,
  apiReplySupportTicket,
} from '../lib/agencyClient';
import { formatDateTime } from '../lib/validation';

interface SupportViewProps {
  currentUser: SheetUser;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onNavigateBilling: () => void;
}

const STATUS_BADGE: Record<SupportTicketStatus, string> = {
  OPEN: 'border-amber-200 bg-amber-50 text-amber-800',
  IN_PROGRESS: 'border-blue-200 bg-blue-50 text-blue-800',
  RESOLVED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
};

export const SupportView: React.FC<SupportViewProps> = ({
  currentUser,
  onNotify,
  onNavigateBilling,
}) => {
  const isAdmin = currentUser.role === 'ADMIN';
  const [data, setData] = useState<SupportListResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Admin inline reply drafts
  const [replyDrafts, setReplyDrafts] = useState<Record<string, { status: SupportTicketStatus; reply: string }>>({});
  const [savingTicketId, setSavingTicketId] = useState<string | null>(null);

  const loadTickets = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    setLoadError(null);
    try {
      const next = await apiGetSupportTickets();
      setData(next);
      setReplyDrafts((prev) => {
        const updated = { ...prev };
        for (const t of next.tickets) {
          if (!updated[t.ticketId]) {
            updated[t.ticketId] = { status: t.status, reply: t.adminReply || '' };
          }
        }
        return updated;
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load support tickets.');
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTickets(false);
  }, [loadTickets]);

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (subject.trim().length < 3) {
      onNotify('error', 'Subject Too Short', 'Please enter a short summary of your request.');
      return;
    }
    if (message.trim().length < 5) {
      onNotify('error', 'Message Required', 'Please describe the issue or question.');
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await apiCreateSupportTicket({
        subject: subject.trim(),
        message: message.trim(),
      });
      onNotify('success', 'Ticket Submitted', res.message);
      setSubject('');
      setMessage('');
      await loadTickets(true);
    } catch (err) {
      onNotify('error', 'Submission Failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAdminSave = async (ticket: SupportTicketItem) => {
    const draft = replyDrafts[ticket.ticketId] || {
      status: ticket.status,
      reply: ticket.adminReply || '',
    };
    setSavingTicketId(ticket.ticketId);
    try {
      const res = await apiReplySupportTicket({
        ticketId: ticket.ticketId,
        status: draft.status,
        adminReply: draft.reply,
      });
      onNotify('success', 'Ticket Updated', res.message);
      await loadTickets(true);
    } catch (err) {
      onNotify('error', 'Update Failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setSavingTicketId(null);
    }
  };

  const hasPriorityAccess = isAdmin || Boolean(data?.hasPriorityAccess);
  const tickets = data?.tickets ?? [];

  if (isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <RefreshCw className="mx-auto h-5 w-5 animate-spin text-blue-700" />
        <p className="mt-2 text-xs text-slate-500">Loading support center...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <LifeBuoy className="h-4 w-4 text-blue-700" />
            <h2 className="text-base font-bold text-slate-900">
              {isAdmin ? 'Support Ticket Queue (Admin)' : 'Priority Support'}
            </h2>
            <span
              className={`rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                hasPriorityAccess
                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-slate-100 text-slate-600'
              }`}
            >
              {isAdmin ? 'Admin' : hasPriorityAccess ? 'Priority Queue' : 'Business Feature'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {isAdmin
              ? 'Review and reply to priority support requests from Business / Agency customers.'
              : hasPriorityAccess
                ? 'Submit requests directly to the administrator with priority status tracking.'
                : 'In-app priority ticketing is included with Business / Agency plans. Standard email support is always available below.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadTickets(false)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </section>

      {loadError && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          {loadError}
        </section>
      )}

      {/* Non-Business Info Card */}
      {!hasPriorityAccess && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Upgrade for In-App Priority Support</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Free and Pro users can reach us anytime by email at{' '}
                <a
                  href="mailto:support@teamworkspace.site"
                  className="font-semibold text-blue-700 hover:underline"
                >
                  support@teamworkspace.site
                </a>
                . Business / Agency plans unlock fast in-app priority ticket submission and live status tracking.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onNavigateBilling}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
            >
              View Business / Agency Plans
            </button>
            <a
              href="mailto:support@teamworkspace.site?subject=TeamWorkspace.site%20Support"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Mail className="h-3.5 w-3.5" />
              Email Support
            </a>
          </div>
        </section>
      )}

      {/* Create Ticket Form */}
      {hasPriorityAccess && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <Send className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-slate-900">Submit Priority Request</h3>
          </div>
          <form onSubmit={handleSubmitTicket} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Subject</label>
              <input
                type="text"
                maxLength={140}
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Need help adding a team member or department"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Message</label>
              <textarea
                rows={4}
                maxLength={2000}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe your question or issue clearly..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {isSubmitting ? 'Sending...' : 'Submit Ticket'}
            </button>
          </form>
        </section>
      )}

      {/* Tickets List */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4 flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-slate-500" />
          <h3 className="text-sm font-semibold text-slate-900">
            {isAdmin ? `All Support Tickets (${tickets.length})` : `Your Tickets (${tickets.length})`}
          </h3>
        </div>
        {tickets.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-slate-500">
            No support tickets submitted yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {tickets.map((t) => {
              const draft = replyDrafts[t.ticketId] || { status: t.status, reply: t.adminReply || '' };
              return (
                <article key={t.ticketId} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] text-slate-500">{t.ticketId}</span>
                        <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[t.status]}`}>
                          {t.status}
                        </span>
                        {t.priority === 'HIGH' && (
                          <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                            PRIORITY
                          </span>
                        )}
                      </div>
                      <h4 className="mt-1 text-sm font-semibold text-slate-900">{t.subject}</h4>
                      {isAdmin && (
                        <p className="text-[11px] font-mono text-slate-500">
                          From: {t.userEmail} · Plan: {t.planId}
                        </p>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {formatDateTime(t.createdAt)}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap rounded-lg border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
                    {t.message}
                  </p>

                  {!isAdmin && t.adminReply && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5">
                      <p className="text-[11px] font-semibold text-blue-800">Admin Reply</p>
                      <p className="mt-0.5 whitespace-pre-wrap text-xs text-blue-950">{t.adminReply}</p>
                    </div>
                  )}

                  {isAdmin && (
                    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <div className="md:col-span-7">
                        <input
                          type="text"
                          value={draft.reply}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [t.ticketId]: { ...draft, reply: e.target.value },
                            }))
                          }
                          placeholder="Write reply to customer..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <select
                          value={draft.status}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [t.ticketId]: {
                                ...draft,
                                status: e.target.value as SupportTicketStatus,
                              },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          <option value="OPEN">OPEN</option>
                          <option value="IN_PROGRESS">IN_PROGRESS</option>
                          <option value="RESOLVED">RESOLVED</option>
                        </select>
                      </div>
                      <div className="md:col-span-2">
                        <button
                          type="button"
                          disabled={savingTicketId === t.ticketId}
                          onClick={() => handleAdminSave(t)}
                          className="w-full rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {savingTicketId === t.ticketId ? 'Saving...' : 'Update'}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
