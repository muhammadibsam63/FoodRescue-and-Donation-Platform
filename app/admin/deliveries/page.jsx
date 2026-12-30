'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  faBuilding,
  faCircleCheck,
  faClock,
  faHandHoldingHeart,
  faLocationDot,
  faRotateRight,
  faTriangleExclamation,
  faTruckFast,
  faUser,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { useFetch } from '@/hooks/useFetch';
import { unitLabel } from '@/lib/constants';
import { formatQuantity, formatShortDateTime, relativeTime, timeUntil } from '@/utils/format';
import { apiFetch } from '@/utils/api';
import Icon from '@/components/ui/Icon';
import PageHeader from '@/components/dashboard/PageHeader';
import Stagger from '@/components/dashboard/Stagger';
import StatCard from '@/components/dashboard/StatCard';
import { ErrorCard, InfoTile, ProgressSteps } from '@/components/dashboard/blocks';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import Tabs from '@/components/ui/Tabs';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { SearchBar } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import {
  LIVE_STATUSES,
  OpsBadge,
  asArray,
  assignmentMeta,
  formatEstimate,
  issueTypeLabel,
  normalizeTask,
  openIssues,
  taskSteps,
} from '@/components/volunteer/ops';

const POLL_MS = 45000;

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'available', label: 'Available' },
  { value: 'live', label: 'Live' },
  { value: 'delivered', label: 'Awaiting confirmation' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'issues', label: 'Open issues' },
];

function inFilter(task, filter) {
  switch (filter) {
    case 'available':
      return task.status === 'available';
    case 'live':
      return LIVE_STATUSES.includes(task.status);
    case 'delivered':
      return task.status === 'delivered';
    case 'completed':
      return task.status === 'completed';
    case 'cancelled':
      return ['cancelled', 'declined'].includes(task.status);
    case 'issues':
      return openIssues(task).length > 0;
    default:
      return true;
  }
}

export default function AdminDeliveriesPage() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch('/api/admin/deliveries');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [cancelFor, setCancelFor] = useState('');
  const [cancelReason, setCancelReason] = useState('');

  // Silent polling so monitoring stays current without flashing skeletons.
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      reload({ silent: true });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const deliveries = useMemo(
    () => asArray(data, ['deliveries', 'assignments', 'tasks']).map(normalizeTask),
    [data]
  );

  const counts = useMemo(() => {
    const fromList = {
      total: deliveries.length,
      available: deliveries.filter((t) => t.status === 'available').length,
      live: deliveries.filter((t) => LIVE_STATUSES.includes(t.status)).length,
      delivered: deliveries.filter((t) => t.status === 'delivered').length,
      completed: deliveries.filter((t) => t.status === 'completed').length,
      cancelled: deliveries.filter((t) => ['cancelled', 'declined'].includes(t.status)).length,
      issues: deliveries.filter((t) => openIssues(t).length > 0).length,
    };
    // Prefer server counts when provided; openIssues may be a number or a list.
    const server = data?.counts && typeof data.counts === 'object' ? data.counts : {};
    const serverOpen = Array.isArray(data?.openIssues)
      ? data.openIssues.length
      : Number.isFinite(Number(data?.openIssues)) && data?.openIssues != null
        ? Number(data.openIssues)
        : null;
    const serverTotal = Object.values(server).reduce(
      (sum, value) => sum + (Number.isFinite(Number(value)) ? Number(value) : 0),
      0
    );
    const serverLive = LIVE_STATUSES.reduce((sum, status) => sum + (Number(server[status]) || 0), 0);
    return {
      total: Number(server.total ?? (serverTotal || fromList.total)),
      available: Number(server.available ?? fromList.available),
      live: Number(server.live ?? server.active ?? (serverTotal ? serverLive : fromList.live)),
      delivered: Number(server.delivered ?? server.awaitingConfirmation ?? fromList.delivered),
      completed: Number(server.completed ?? fromList.completed),
      cancelled: Number(
        server.cancelled != null || server.declined != null
          ? (Number(server.cancelled) || 0) + (Number(server.declined) || 0)
          : fromList.cancelled
      ),
      issues: Number(serverOpen ?? server.openIssues ?? fromList.issues),
      issueTasks: Number(data?.openIssueTasks ?? fromList.issues),
    };
  }, [data, deliveries]);

  const q = search.trim().toLowerCase();
  const visible = deliveries.filter((task) => {
    if (!inFilter(task, filter)) return false;
    if (!q) return true;
    return [
      task.title,
      task.orgName,
      task.donorName,
      task.volunteerName,
      task.pickupArea,
      task.dropArea,
      task.statusLabel,
      assignmentMeta(task.status).label,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  async function refresh() {
    setRefreshing(true);
    try {
      await reload({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }

  async function runAction(task, action, payload, copy) {
    if (busyKey) return false;
    setBusyKey(`${task.id}:${action}`);
    try {
      const res = await apiFetch('/api/admin/deliveries', {
        method: 'PATCH',
        body: { assignmentId: task.id, action, ...(payload || {}) },
      });
      toast.success(copy.title, res.message || copy.fallback);
      await reload({ silent: true });
      return true;
    } catch (err) {
      toast.error(copy.error, err.message);
      return false;
    } finally {
      setBusyKey('');
    }
  }

  async function submitCancel(task) {
    const reason = cancelReason.trim();
    if (!reason) {
      toast.error('Add a reason', 'Write why this delivery task is being cancelled so the volunteer and organization understand.');
      return;
    }
    const ok = await runAction(task, 'cancel', { reason }, {
      title: 'Delivery task cancelled',
      fallback: `"${task.title}" was cancelled.`,
      error: 'Could not cancel this task',
    });
    if (ok) {
      setCancelFor('');
      setCancelReason('');
    }
  }

  const tabCounts = {
    all: counts.total,
    available: counts.available,
    live: counts.live,
    delivered: counts.delivered,
    completed: counts.completed,
    cancelled: counts.cancelled,
    issues: counts.issueTasks,
  };

  return (
    <div>
      <PageHeader
        eyebrow="Delivery monitoring"
        title="Delivery monitoring"
        description="Every volunteer delivery in one place: available tasks, live pickups, deliveries waiting for organization confirmation, and open issues that need attention."
      >
        <Button variant="outline" className="min-h-11" onClick={refresh} loading={refreshing} disabled={refreshing}>
          {!refreshing ? <Icon icon={faRotateRight} className="h-4 w-4" /> : null}
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      </PageHeader>

      <Stagger className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Total deliveries" value={counts.total} icon={faTruckFast} tone="white" hint="All delivery tasks" />
        <StatCard label="Available" value={counts.available} icon={faHandHoldingHeart} tone={counts.available > 0 ? 'amber' : 'mint'} hint="Waiting for a volunteer" />
        <StatCard label="Live now" value={counts.live} icon={faLocationDot} tone="mint" hint="Pickup or delivery in progress" />
        <StatCard label="Awaiting confirmation" value={counts.delivered} icon={faClock} tone={counts.delivered > 0 ? 'amber' : 'white'} hint="Organization must confirm handover" />
        <StatCard label="Open issues" value={counts.issues} icon={faTriangleExclamation} tone={counts.issues > 0 ? 'amber' : 'forest'} hint="Reported by volunteers" />
      </Stagger>

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          tabs={FILTERS.map((f) => ({ ...f, count: tabCounts[f.value] }))}
          value={filter}
          onChange={setFilter}
          className="w-full sm:w-fit"
        />
        <SearchBar
          value={search}
          onChange={setSearch}
          placeholder="Search food, volunteer, organization…"
          label="Search deliveries"
          className="w-full sm:max-w-xs"
        />
      </div>

      {error && data ? (
        <p
          className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-mutedred/40 bg-[#FBEAE7] px-4 py-3 text-sm font-medium text-[#B23A2E]"
          role="alert"
        >
          <Icon icon={faTriangleExclamation} className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">Could not refresh deliveries: {error} Showing the last loaded list.</span>
          <button type="button" onClick={refresh} className="min-h-9 shrink-0 rounded-full px-2 font-bold underline underline-offset-2">
            Try again
          </button>
        </p>
      ) : null}

      {loading && !data ? (
        <TableSkeleton rows={3} cols={3} />
      ) : error && !data ? (
        <ErrorCard message={error} onRetry={() => reload()} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={faTruckFast}
          title={
            search
              ? 'No deliveries match your search'
              : filter === 'issues'
                ? 'No open issues'
                : filter === 'available'
                  ? 'No available deliveries'
                  : filter === 'live'
                    ? 'No live deliveries right now'
                    : 'No deliveries in this view'
          }
          description={
            search
              ? 'Try a different food name, volunteer or organization, or clear the search.'
              : 'Delivery tasks appear here when organizations request volunteer pickup or volunteers accept open deliveries. This page refreshes automatically.'
          }
          action={
            search ? (
              <Button variant="outline" className="min-h-11" onClick={() => setSearch('')}>
                Clear search
              </Button>
            ) : filter !== 'all' ? (
              <Button variant="outline" className="min-h-11" onClick={() => setFilter('all')}>
                View all deliveries
              </Button>
            ) : (
              <Button variant="outline" className="min-h-11" onClick={refresh} loading={refreshing} disabled={refreshing}>
                {!refreshing ? <Icon icon={faRotateRight} className="h-4 w-4" /> : null}
                {refreshing ? 'Refreshing…' : 'Check again'}
              </Button>
            )
          }
        />
      ) : (
        <Stagger depKey={`${filter}-${search}`} className="space-y-5">
          {visible.map((task) => {
            const issues = openIssues(task);
            const estimate = formatEstimate(task);
            const canCancel = task.status === 'available' || LIVE_STATUSES.includes(task.status);
            const resolving = busyKey === `${task.id}:resolve_issue`;
            const cancelling = busyKey === `${task.id}:cancel`;
            const anyBusy = Boolean(busyKey);
            const deadlinePast =
              task.deadline && new Date(task.deadline).getTime() < Date.now() && LIVE_STATUSES.includes(task.status);
            return (
              <article key={task.id} className="card overflow-hidden transition hover:shadow-lift">
                <div className="p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-display text-[17px] font-bold text-ink">{task.title}</h3>
                      <p className="mt-0.5 text-xs text-muted">
                        {task.quantity != null ? `${formatQuantity(task.quantity, unitLabel(task.unit))} · ` : ''}
                        {task.assignedAt ? `Created ${relativeTime(task.assignedAt)}` : 'Delivery task'}
                        {estimate ? ` · ${estimate} (estimate)` : ''}
                      </p>
                    </div>
                    <OpsBadge status={task.status} label={task.statusLabel} />
                  </div>

                  <ProgressSteps steps={taskSteps(task.status)} className="mt-4" />

                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <InfoTile
                      icon={faUser}
                      label="Volunteer"
                      value={task.volunteerName || (task.status === 'available' ? 'Not accepted yet' : 'Volunteer assigned')}
                      sub={task.volunteerPhone || null}
                    />
                    <InfoTile
                      icon={faBuilding}
                      label="Organization"
                      value={task.orgName}
                      sub={[task.orgContactPerson, task.orgPhone].filter(Boolean).join(' · ') || task.dropArea || null}
                    />
                    <InfoTile
                      icon={faHandHoldingHeart}
                      label="Donor"
                      value={task.donorName}
                      sub={[task.contactPhone, task.pickupArea].filter(Boolean).join(' · ') || null}
                    />
                    <InfoTile
                      icon={faClock}
                      label="Deadline"
                      value={task.deadline ? formatShortDateTime(task.deadline) : 'No deadline set'}
                      sub={task.deadline ? (deadlinePast ? 'Deadline passed' : timeUntil(task.deadline)) : null}
                    />
                  </div>

                  {issues.length ? (
                    <div className="mt-4 rounded-2xl border border-amberbrand/40 bg-[#FBF3E2] px-4 py-3" role="alert">
                      <p className="flex items-center gap-1.5 text-[13px] font-bold text-[#96690F]">
                        <Icon icon={faTriangleExclamation} className="h-3.5 w-3.5" />
                        {issues.length} open issue{issues.length === 1 ? '' : 's'}
                      </p>
                      <ul className="mt-1.5 space-y-1 text-[13px] leading-relaxed text-muted">
                        {issues.map((issue, i) => (
                          <li key={issue.id || i}>
                            <span className="font-semibold text-ink">{issueTypeLabel(issue.type)}: </span>
                            {issue.message}
                            {issue.reportedBy ? <span> — {issue.reportedBy}</span> : null}
                            {issue.createdAt ? <span className="text-xs"> · {relativeTime(issue.createdAt)}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {task.status === 'completed' && task.handoverConfirmedAt ? (
                    <p className="mt-4 flex items-start gap-2 rounded-2xl border border-emerald-100 bg-mint/60 px-4 py-3 text-[13px] leading-relaxed text-softemerald" role="status">
                      <Icon icon={faCircleCheck} className="mt-0.5 h-4 w-4 shrink-0" />
                      Handover confirmed by the organization {relativeTime(task.handoverConfirmedAt)}.
                    </p>
                  ) : null}
                </div>

                {issues.length || canCancel ? (
                  <div className="border-t border-line bg-soft/60 px-5 py-4 sm:px-6">
                    {cancelFor === task.id ? (
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          submitCancel(task);
                        }}
                      >
                        <label htmlFor={`cancel-reason-${task.id}`} className="text-sm font-bold text-ink">
                          Cancel this delivery task
                        </label>
                        <p className="mt-1 text-[13px] leading-relaxed text-muted">
                          The volunteer and organization will be told. Write the reason below.
                        </p>
                        <textarea
                          id={`cancel-reason-${task.id}`}
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          rows={2}
                          maxLength={500}
                          placeholder="Example: Donor cancelled the donation."
                          disabled={anyBusy}
                          className="mt-3 w-full rounded-xl border border-line bg-graphite px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-emerald focus:ring-4 focus:ring-emerald/10 disabled:opacity-60"
                        />
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Button
                            type="submit"
                            variant="dangerSoft"
                            size="sm"
                            className="min-h-11 px-4"
                            loading={cancelling}
                            disabled={anyBusy || !cancelReason.trim()}
                          >
                            {cancelling ? 'Cancelling…' : 'Yes, cancel task'}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-h-11 px-4"
                            disabled={anyBusy}
                            onClick={() => {
                              setCancelFor('');
                              setCancelReason('');
                            }}
                          >
                            Keep task
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {issues.length ? (
                          <Button
                            size="sm"
                            className="min-h-11 px-4"
                            loading={resolving}
                            disabled={anyBusy}
                            aria-busy={resolving}
                            onClick={() =>
                              runAction(task, 'resolve_issue', {}, {
                                title: issues.length === 1 ? 'Issue resolved' : 'Issues resolved',
                                fallback: `Open issues on "${task.title}" were marked resolved.`,
                                error: 'Could not resolve the issue',
                              })
                            }
                          >
                            {!resolving ? <Icon icon={faCircleCheck} className="h-4 w-4" /> : null}
                            {resolving ? 'Resolving…' : issues.length === 1 ? 'Resolve issue' : 'Resolve open issues'}
                          </Button>
                        ) : null}
                        {canCancel ? (
                          <Button
                            variant="dangerSoft"
                            size="sm"
                            className="min-h-11 px-4"
                            disabled={anyBusy}
                            onClick={() => {
                              setCancelFor(task.id);
                              setCancelReason('');
                            }}
                          >
                            <Icon icon={faXmark} className="h-4 w-4" />
                            Cancel task
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </Stagger>
      )}
    </div>
  );
}
