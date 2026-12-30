'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  faBell,
  faBoxOpen,
  faCalendarDay,
  faCircleCheck,
  faClock,
  faClockRotateLeft,
  faHandHoldingHeart,
  faHourglassHalf,
  faPercent,
  faRotateRight,
  faTruckFast,
  faUserPen,
} from '@fortawesome/free-solid-svg-icons';
import { useFetch } from '@/hooks/useFetch';
import Icon from '@/components/ui/Icon';
import GamificationPanel from '@/components/dashboard/GamificationPanel';
import { ErrorCard, ViewAllLink } from '@/components/dashboard/blocks';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import { relativeTime } from '@/utils/format';
import {
  CLOSED_BY_ORG_LABEL,
  TaskCard,
  asArray,
  assignmentMeta,
  isClosedByOrg,
  normalizeTask,
  sortTasksByDeadline,
  taskInCategory,
  taskSortTime,
  useTaskAdvance,
  volunteerMetrics,
} from '@/components/volunteer/ops';

const GLASS =
  'rounded-3xl border border-emerald-300/[0.14] bg-[linear-gradient(160deg,rgba(34,47,41,0.82),rgba(18,26,22,0.78))] shadow-[0_18px_44px_-22px_rgba(0,0,0,0.75)] backdrop-blur-xl';

function MetricCard({ label, value, suffix = '', hint, icon, href }) {
  return (
    <Link
      href={href}
      className={`${GLASS} group relative block overflow-hidden p-4 transition duration-300 hover:-translate-y-0.5 hover:border-emerald-300/35 active:scale-[0.99] sm:p-5`}
    >
      <span
        className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-300 opacity-70 transition-opacity group-hover:opacity-100"
        aria-hidden="true"
      />
      <div className="flex items-start justify-between gap-2">
        <p className="text-[12px] font-semibold leading-snug text-[#A9BAB1]">{label}</p>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-300/25 bg-emerald-400/10 text-emerald-300">
          <Icon icon={icon} className="h-4 w-4" />
        </span>
      </div>
      <p className="num mt-2.5 font-display text-[30px] font-extrabold leading-none tracking-tight text-[#F2F7F4]">
        {value}
        {suffix ? <span className="text-lg text-teal-300">{suffix}</span> : null}
      </p>
      <p className="mt-1.5 text-xs leading-relaxed text-[#A9BAB1]">{hint}</p>
    </Link>
  );
}

function OverviewSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading your volunteer overview">
      <div className={`${GLASS} p-6 sm:p-8`}>
        <div className="skeleton h-4 w-40" />
        <div className="skeleton mt-4 h-9 w-72 max-w-full" />
        <div className="skeleton mt-3 h-4 w-96 max-w-full" />
        <div className="mt-6 flex gap-3">
          <div className="skeleton h-12 w-40 rounded-full" />
          <div className="skeleton h-12 w-40 rounded-full" />
        </div>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className={`${GLASS} p-5`}>
            <div className="skeleton h-4 w-24" />
            <div className="skeleton mt-4 h-8 w-16" />
            <div className="skeleton mt-3 h-3 w-full" />
          </div>
        ))}
      </div>
      <div className={`${GLASS} mt-5 p-6`}>
        <div className="skeleton h-5 w-48" />
        <div className="skeleton mt-4 h-40 w-full rounded-2xl" />
      </div>
    </div>
  );
}

export default function VolunteerOverviewPage() {
  const { data, loading, error, reload } = useFetch('/api/volunteer/tasks');
  const { data: me } = useFetch('/api/auth/me');
  const { busyId, advance, act } = useTaskAdvance(reload);
  const [refreshing, setRefreshing] = useState(false);

  const tasks = useMemo(() => asArray(data, ['tasks', 'assignments']).map((t) => normalizeTask(t)), [data]);
  const available = useMemo(() => asArray(data, ['availableTasks']).map((t) => normalizeTask(t)), [data]);
  const closedMarketplace = useMemo(
    () => asArray(data, ['closedMarketplaceTasks']).map((t) => normalizeTask(t, { closedByOrg: true })),
    [data]
  );
  const metrics = volunteerMetrics(data, tasks, available);

  const active = sortTasksByDeadline(tasks.filter((t) => taskInCategory(t, 'active')));
  const priorityTask = active[0] || sortTasksByDeadline(available)[0] || null;
  const priorityIsAvailable = Boolean(priorityTask && priorityTask.status === 'available');

  const recent = useMemo(() => {
    const seen = new Set();
    return [...tasks, ...closedMarketplace]
      .filter((t) => {
        if (!t.id || seen.has(t.id)) return false;
        seen.add(t.id);
        return true;
      })
      .sort((a, b) => taskSortTime(b) - taskSortTime(a))
      .slice(0, 6);
  }, [tasks, closedMarketplace]);

  const firstName = me?.user?.name?.trim().split(' ')[0] || '';
  const profileStatus = data?.profileStatus;
  const profilePending = profileStatus && profileStatus !== 'approved';

  async function refresh() {
    setRefreshing(true);
    try {
      await reload({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }

  if (loading && !data) return <OverviewSkeleton />;
  if (error && !data) return <ErrorCard message={error} onRetry={() => reload()} />;

  const metricCards = [
    { label: 'Available', value: metrics.available, hint: 'Open deliveries you can accept', icon: faBoxOpen, href: '/volunteer/tasks?tab=available' },
    { label: 'Active', value: metrics.active, hint: 'Your pickups and deliveries in progress', icon: faTruckFast, href: '/volunteer/tasks?tab=active' },
    { label: 'Collected', value: metrics.collected, hint: 'Food in hand, on its way', icon: faHandHoldingHeart, href: '/volunteer/tasks?tab=collected' },
    { label: 'Delivered', value: metrics.delivered, hint: 'Handed over to organizations', icon: faCircleCheck, href: '/volunteer/tasks?tab=delivered' },
    { label: 'Pending confirmations', value: metrics.pendingConfirmations, hint: 'Waiting for the organization to confirm', icon: faHourglassHalf, href: '/volunteer/tasks?tab=pending' },
    { label: 'Completed', value: metrics.completed, hint: 'Confirmed handovers, all time', icon: faClockRotateLeft, href: '/volunteer/history' },
    { label: 'Today', value: metrics.todayCompleted, hint: 'Deliveries completed today', icon: faCalendarDay, href: '/volunteer/history' },
    {
      label: 'Success rate',
      value: metrics.successRate == null ? '—' : metrics.successRate,
      suffix: metrics.successRate == null ? '' : '%',
      hint: metrics.successRate == null ? 'Shown after your first closed task' : 'Completed vs closed tasks',
      icon: faPercent,
      href: '/volunteer/history',
    },
  ];

  const quickActions = [
    { href: '/volunteer/tasks?tab=available', icon: faBoxOpen, title: 'Find a delivery', description: 'Accept an open pickup near you' },
    { href: '/volunteer/tasks?tab=active', icon: faTruckFast, title: 'My active tasks', description: 'Collect, deliver and update each step' },
    { href: '/volunteer/history', icon: faClockRotateLeft, title: 'Delivery history', description: 'Completed and closed tasks' },
    { href: '/volunteer/notifications', icon: faBell, title: 'Notifications', description: 'Assignments and account updates' },
    { href: '/volunteer/profile', icon: faUserPen, title: 'Edit profile', description: 'Phone, area, vehicle and availability' },
  ];

  return (
    <div>
      {/* Welcome hero */}
      <section className={`${GLASS} relative overflow-hidden p-6 sm:p-8`}>
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-teal-400/15 blur-3xl" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-28 left-1/3 h-56 w-56 rounded-full bg-emerald-500/15 blur-3xl" aria-hidden="true" />
        <div className="relative">
          <p className="eyebrow">
            <span className="gold-rule" aria-hidden="true" />
            Volunteer portal
          </p>
          <h1 className="mt-3 font-display text-[28px] font-extrabold leading-tight tracking-tight text-[#F2F7F4] sm:text-[36px]">
            Welcome back{firstName ? `, ${firstName}` : ''}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#A9BAB1] sm:text-[15px]">
            {metrics.active > 0
              ? `You have ${metrics.active} active ${metrics.active === 1 ? 'task' : 'tasks'} in progress. Update each step so the organization can follow the food.`
              : metrics.available > 0
                ? `${metrics.available} ${metrics.available === 1 ? 'delivery is' : 'deliveries are'} waiting for a volunteer. Accept one to see the exact pickup address.`
                : 'No deliveries are waiting right now. New pickups from verified welfare organizations will appear here.'}
          </p>
          {profilePending ? (
            <p className="mt-4 inline-flex max-w-full items-start gap-2 rounded-2xl border border-amber-300/30 bg-amber-400/10 px-4 py-3 text-[13px] leading-relaxed text-amber-200" role="status">
              <Icon icon={faClock} className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Your volunteer profile is <strong>{String(profileStatus).replaceAll('_', ' ')}</strong>. You can
                browse available deliveries, but accepting one may need an approved profile.
              </span>
            </p>
          ) : null}
          <div className="mt-6 flex flex-wrap gap-3">
            <Button href="/volunteer/tasks" className="min-h-12 px-6">
              <Icon icon={faTruckFast} className="h-4 w-4" />
              Open my tasks
            </Button>
            <Button href="/volunteer/tasks?tab=available" variant="outline" className="min-h-12 px-6">
              <Icon icon={faBoxOpen} className="h-4 w-4" />
              Available deliveries
            </Button>
            <Button variant="outline" className="min-h-12 px-5" onClick={refresh} loading={refreshing} disabled={refreshing}>
              {!refreshing ? <Icon icon={faRotateRight} className="h-4 w-4" /> : null}
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        </div>
      </section>

      {error && data ? (
        <p className="mt-5 flex flex-wrap items-center gap-2 rounded-2xl border border-red-300/30 bg-red-400/10 px-4 py-3 text-sm font-medium text-red-200" role="alert">
          <span className="min-w-0 flex-1">Could not refresh your overview: {error} Showing the last loaded data.</span>
          <button type="button" onClick={refresh} className="min-h-11 shrink-0 rounded-full px-3 font-bold underline underline-offset-2">
            Try again
          </button>
        </p>
      ) : null}

      {/* Metrics */}
      <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {metricCards.map((card) => (
          <MetricCard key={card.label} {...card} />
        ))}
      </div>

      <GamificationPanel
        data={{ ...(data?.rewards || {}), points: data?.rewards?.points ?? data?.points }}
        title="Your recognition"
        className="mt-5"
      />

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.35fr_0.65fr]">
        {/* Current / priority task */}
        <section className={`${GLASS} overflow-hidden`} aria-label={priorityIsAvailable ? 'Next available delivery' : 'Current priority task'}>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-emerald-300/10 px-5 py-4 sm:px-6">
            <div>
              <h2 className="font-display text-[17px] font-bold leading-tight text-[#F2F7F4]">
                {priorityIsAvailable ? 'Next available delivery' : 'Current priority task'}
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-[#A9BAB1]">
                {priorityIsAvailable
                  ? 'The most urgent open delivery. Accept it to unlock the exact address and phone.'
                  : 'Your most urgent active pickup or delivery, earliest deadline first.'}
              </p>
            </div>
            <ViewAllLink href="/volunteer/tasks" label="All tasks" />
          </div>
          <div className="p-4 sm:p-5">
            {priorityTask ? (
              <TaskCard
                task={priorityTask}
                busyId={busyId}
                onAdvance={advance}
                onAction={act}
                onChanged={() => reload({ silent: true })}
              />
            ) : (
              <EmptyState
                icon={faHandHoldingHeart}
                title="No active or available tasks right now"
                description="When a welfare organization needs a volunteer, the delivery appears here with the pickup area, drop-off and step-by-step status buttons."
                action={
                  <Button href="/volunteer/history" variant="outline" className="min-h-12">
                    <Icon icon={faClockRotateLeft} className="h-4 w-4" />
                    View delivery history
                  </Button>
                }
              />
            )}
          </div>
        </section>

        <div className="space-y-5">
          {/* Quick actions */}
          <section className={`${GLASS} p-4 sm:p-5`} aria-label="Quick actions">
            <h2 className="px-1 font-display text-[15px] font-bold text-[#F2F7F4]">Quick actions</h2>
            <div className="mt-3 space-y-2">
              {quickActions.map((action) => (
                <Link
                  key={action.href + action.title}
                  href={action.href}
                  className="group flex min-h-[60px] items-center gap-3.5 rounded-2xl border border-white/[0.06] bg-white/[0.04] p-3.5 transition hover:border-emerald-300/30 hover:bg-emerald-400/10 active:scale-[0.99]"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-emerald-300/25 bg-emerald-400/10 text-emerald-300 transition group-hover:scale-105">
                    <Icon icon={action.icon} className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-[#F2F7F4]">{action.title}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-[#A9BAB1]">{action.description}</span>
                  </span>
                </Link>
              ))}
            </div>
          </section>

          {/* Recent activity */}
          <section className={`${GLASS} p-4 sm:p-5`} aria-label="Recent activity">
            <div className="flex items-center justify-between gap-3 px-1">
              <h2 className="font-display text-[15px] font-bold text-[#F2F7F4]">Recent activity</h2>
              <ViewAllLink href="/volunteer/history" label="History" />
            </div>
            {recent.length === 0 ? (
              <p className="px-1 py-6 text-center text-sm leading-relaxed text-[#A9BAB1]">
                Nothing yet. Accepted, delivered and closed tasks will show up here.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-white/[0.06]">
                {recent.map((task) => {
                  const closedOrg = isClosedByOrg(task);
                  const when = taskSortTime(task);
                  return (
                    <li key={task.id}>
                      <Link
                        href={taskInCategory(task, 'active') || task.status === 'available' ? '/volunteer/tasks' : '/volunteer/history'}
                        className="flex min-h-[56px] items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-white/[0.05]"
                      >
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                            closedOrg
                              ? 'border-teal-300/30 bg-teal-400/10 text-teal-300'
                              : 'border-emerald-300/25 bg-emerald-400/10 text-emerald-300'
                          }`}
                        >
                          <Icon icon={closedOrg ? faCircleCheck : faTruckFast} className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-[#F2F7F4]">{task.title}</span>
                          <span className="mt-0.5 block truncate text-xs text-[#A9BAB1]">
                            {closedOrg ? CLOSED_BY_ORG_LABEL : assignmentMeta(task.status).label}
                            {task.orgName ? ` · ${task.orgName}` : ''}
                          </span>
                        </span>
                        {when ? (
                          <span className="shrink-0 text-[11px] font-medium text-[#A9BAB1]">
                            {relativeTime(new Date(when).toISOString())}
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
