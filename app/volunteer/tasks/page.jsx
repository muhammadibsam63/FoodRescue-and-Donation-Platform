'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  faClockRotateLeft,
  faMagnifyingGlass,
  faRotateRight,
  faTriangleExclamation,
  faTruckFast,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { useFetch } from '@/hooks/useFetch';
import Icon from '@/components/ui/Icon';
import PageHeader from '@/components/dashboard/PageHeader';
import Stagger from '@/components/dashboard/Stagger';
import { ErrorCard } from '@/components/dashboard/blocks';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import { cn } from '@/utils/cn';
import {
  TaskCard,
  asArray,
  assignmentMeta,
  isClosedByOrg,
  normalizeTask,
  sortTasksByDeadline,
  taskInCategory,
  taskSortTime,
  useTaskAdvance,
} from '@/components/volunteer/ops';

const POLL_MS = 30000;

const TABS = [
  { value: 'available', label: 'Available', hint: 'Open deliveries you can accept. Only the pickup area is shown until you accept — the exact address and phone unlock after.' },
  { value: 'active', label: 'Active', hint: 'Your tasks in progress, earliest deadline first. Update each step so the organization can follow you.' },
  { value: 'collected', label: 'Collected', hint: 'Food you have picked up and are taking to the organization.' },
  { value: 'delivered', label: 'Delivered', hint: 'Food handed over to organizations, including confirmed handovers.' },
  { value: 'pending', label: 'Pending confirmation', hint: 'You marked these delivered. The organization still needs to confirm handover.' },
  { value: 'completed', label: 'Completed', hint: 'Handovers confirmed by the organization. Thank you.' },
  { value: 'cancelled', label: 'Cancelled', hint: 'Closed tasks, including deliveries the organization collected directly itself.' },
  { value: 'all', label: 'All', hint: 'Every available, active and closed task in one list.' },
];

const EMPTY_COPY = {
  available: {
    title: 'No deliveries available right now',
    description:
      'When a welfare organization needs a volunteer for a pickup, the delivery appears here. This list refreshes automatically.',
  },
  active: {
    title: 'No active tasks',
    description:
      'Accept a delivery from the Available tab, or wait for an organization to assign you one. Your current pickup and delivery steps will show here.',
  },
  collected: {
    title: 'Nothing collected yet',
    description: 'After you verify the pickup code and mark the food collected, the task moves here while you deliver it.',
  },
  delivered: {
    title: 'No deliveries yet',
    description: 'After you hand food to an organization and mark the task delivered, it is kept here.',
  },
  pending: {
    title: 'Nothing waiting for confirmation',
    description: 'When you mark a task delivered, it waits here until the organization confirms the handover.',
  },
  completed: {
    title: 'No completed deliveries yet',
    description: 'Confirmed handovers will be kept here as your delivery record.',
  },
  cancelled: {
    title: 'No cancelled or closed tasks',
    description:
      'Cancelled tasks and deliveries the organization collected directly will appear here, clearly labelled.',
  },
  all: {
    title: 'No tasks yet',
    description: 'Available deliveries and tasks assigned to you will appear here with collection and delivery details.',
  },
};

function matchesSearch(task, q) {
  if (!q) return true;
  return [
    task.title,
    task.orgName,
    task.donorName,
    task.pickupArea,
    task.dropArea,
    task.statusLabel,
    assignmentMeta(task.status).label,
    isClosedByOrg(task) ? 'organization collected directly closed' : '',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .includes(q);
}

function TasksSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading your tasks">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="rounded-3xl border border-emerald-300/[0.14] bg-[linear-gradient(160deg,rgba(34,47,41,0.82),rgba(18,26,22,0.78))] p-5 backdrop-blur-xl sm:p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="skeleton h-6 w-64 max-w-full" />
              <div className="skeleton mt-2 h-4 w-44 max-w-full" />
            </div>
            <div className="skeleton h-7 w-24 rounded-full" />
          </div>
          <div className="skeleton mt-5 h-2 w-full rounded-full" />
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="skeleton h-20 rounded-2xl" />
            <div className="skeleton h-20 rounded-2xl" />
          </div>
          <div className="mt-5 flex justify-end">
            <div className="skeleton h-12 w-44 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function VolunteerTasksPage() {
  const { data, loading, error, reload } = useFetch('/api/volunteer/tasks');
  const { busyId, advance, act } = useTaskAdvance(reload);
  const [tab, setTab] = useState('active');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // Deep links from the overview (?tab=available etc.) pick the starting tab.
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    if (requested && TABS.some((t) => t.value === requested)) setTab(requested);
  }, []);

  // Keep the list fresh while the volunteer is working; silent so the page
  // never flashes a skeleton, and skipped while the tab is hidden.
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      reload({ silent: true });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const tasks = useMemo(() => asArray(data, ['tasks', 'assignments']).map((t) => normalizeTask(t)), [data]);
  const available = useMemo(() => asArray(data, ['availableTasks']).map((t) => normalizeTask(t)), [data]);
  const closedMarketplace = useMemo(
    () => asArray(data, ['closedMarketplaceTasks']).map((t) => normalizeTask(t, { closedByOrg: true })),
    [data]
  );

  // One deduplicated universe: my tasks + open pool + org self-pickup
  // closures. A closure already present in my tasks keeps its org label.
  const universe = useMemo(() => {
    const byId = new Map();
    for (const task of [...tasks, ...available, ...closedMarketplace]) {
      if (!task.id) continue;
      const existing = byId.get(task.id);
      if (!existing || (isClosedByOrg(task) && !isClosedByOrg(existing))) byId.set(task.id, task);
    }
    return [...byId.values()];
  }, [tasks, available, closedMarketplace]);

  const counts = useMemo(() => {
    const result = {};
    for (const { value } of TABS) {
      result[value] =
        value === 'available'
          ? available.length
          : universe.filter((t) => taskInCategory(t, value)).length;
    }
    return result;
  }, [universe, available]);

  const q = search.trim().toLowerCase();
  const visible = useMemo(() => {
    const inTab =
      tab === 'available' ? available : universe.filter((t) => taskInCategory(t, tab));
    const filtered = inTab.filter((task) => matchesSearch(task, q));
    if (tab === 'available' || tab === 'active' || tab === 'collected') {
      return sortTasksByDeadline(filtered);
    }
    return [...filtered].sort((a, b) => taskSortTime(b) - taskSortTime(a));
  }, [tab, available, universe, q]);

  const profileStatus = data?.profileStatus;
  const profilePending = profileStatus && profileStatus !== 'approved';
  const activeTab = TABS.find((t) => t.value === tab) || TABS[1];

  async function refresh() {
    setRefreshing(true);
    try {
      await reload({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }

  const emptyCopy = search
    ? {
        title: 'No tasks match your search',
        description: 'Try a different food name, area or organization, or check another tab.',
      }
    : EMPTY_COPY[tab] || EMPTY_COPY.all;

  return (
    <div>
      <PageHeader
        eyebrow="Volunteer tasks"
        title="My tasks"
        description="Accept an available delivery, then update each step: start to pickup, arrived, collected, delivering and delivered. The organization sees your progress."
      >
        <Button variant="outline" className="min-h-12 px-5" onClick={refresh} loading={refreshing} disabled={refreshing}>
          {!refreshing ? <Icon icon={faRotateRight} className="h-4 w-4" /> : null}
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      </PageHeader>

      {profilePending ? (
        <p
          className="mb-5 flex items-start gap-2.5 rounded-2xl border border-amber-300/30 bg-amber-400/10 px-4 py-3.5 text-sm leading-relaxed text-amber-200"
          role="status"
        >
          <Icon icon={faTriangleExclamation} className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Your volunteer profile is <strong>{String(profileStatus).replaceAll('_', ' ')}</strong>. You can see
            available deliveries, but accepting one may need an approved profile.
          </span>
        </p>
      ) : null}

      <div className="mb-3 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div
          className="scrollbar-thin flex gap-1.5 overflow-x-auto rounded-2xl border border-emerald-300/[0.14] bg-[rgba(18,26,22,0.72)] p-1.5 backdrop-blur-xl"
          role="tablist"
          aria-label="Task categories"
        >
          {TABS.map(({ value, label }) => {
            const selected = value === tab;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setTab(value)}
                className={cn(
                  'inline-flex min-h-12 shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition active:scale-[0.98]',
                  selected
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-500 font-bold text-white shadow-[0_10px_24px_-10px_rgba(16,185,129,0.8)]'
                    : 'text-[#A9BAB1] hover:bg-white/[0.06] hover:text-white'
                )}
              >
                {label}
                <span
                  className={cn(
                    'num rounded-full px-2 py-0.5 text-[11px] font-extrabold leading-none',
                    selected ? 'bg-white/25 text-white' : 'bg-white/[0.08] text-[#A9BAB1]'
                  )}
                >
                  {counts[value] ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full shrink-0 xl:max-w-xs">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#A9BAB1]">
            <Icon icon={faMagnifyingGlass} className="h-4 w-4" />
          </span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks, areas, organizations…"
            aria-label="Search tasks"
            className="min-h-12 w-full rounded-2xl border border-emerald-300/[0.14] bg-[rgba(18,26,22,0.72)] py-3 pl-11 pr-12 text-sm text-[#F2F7F4] outline-none backdrop-blur-xl transition placeholder:text-[#A9BAB1]/70 focus:border-emerald-400/60 focus:ring-4 focus:ring-emerald-400/15"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-[#A9BAB1] transition hover:bg-white/[0.08] hover:text-white"
            >
              <Icon icon={faXmark} className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      <p className="mb-5 px-1 text-[13px] leading-relaxed text-[#A9BAB1]" role="status">
        {activeTab.hint}
      </p>

      {error && data ? (
        <p
          className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-red-300/30 bg-red-400/10 px-4 py-3 text-sm font-medium text-red-200"
          role="alert"
        >
          <Icon icon={faTriangleExclamation} className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">Could not refresh your tasks: {error} Showing the last loaded list.</span>
          <button type="button" onClick={refresh} className="min-h-11 shrink-0 rounded-full px-3 font-bold underline underline-offset-2">
            Try again
          </button>
        </p>
      ) : null}

      {loading && !data ? (
        <TasksSkeleton />
      ) : error && !data ? (
        <ErrorCard message={error} onRetry={() => reload()} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={faTruckFast}
          title={emptyCopy.title}
          description={emptyCopy.description}
          action={
            search ? (
              <Button variant="outline" className="min-h-12 px-5" onClick={() => setSearch('')}>
                Clear search
              </Button>
            ) : tab === 'available' ? (
              <Button variant="outline" className="min-h-12 px-5" onClick={refresh} loading={refreshing} disabled={refreshing}>
                {!refreshing ? <Icon icon={faRotateRight} className="h-4 w-4" /> : null}
                {refreshing ? 'Refreshing…' : 'Check again'}
              </Button>
            ) : tab !== 'active' ? (
              <Button className="min-h-12 px-5" onClick={() => setTab('available')}>
                <Icon icon={faTruckFast} className="h-4 w-4" />
                See available deliveries
              </Button>
            ) : (
              <Button href="/volunteer/history" variant="outline" className="min-h-12 px-5">
                <Icon icon={faClockRotateLeft} className="h-4 w-4" />
                View history
              </Button>
            )
          }
        />
      ) : (
        <Stagger depKey={`${tab}-${search}`} className="space-y-5">
          {visible.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              busyId={busyId}
              onAdvance={advance}
              onAction={act}
              onChanged={reload}
            />
          ))}
        </Stagger>
      )}
    </div>
  );
}
