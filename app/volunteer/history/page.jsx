'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  faArrowDownWideShort,
  faBuilding,
  faChevronLeft,
  faChevronRight,
  faCircleCheck,
  faClockRotateLeft,
  faHourglassHalf,
  faMagnifyingGlass,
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
  CLOSED_BY_ORG_LABEL,
  TaskCard,
  asArray,
  assignmentMeta,
  isClosedByOrg,
  normalizeTask,
  taskSortTime,
} from '@/components/volunteer/ops';

const PAGE_SIZE = 8;

const FILTERS = [
  { value: 'all', label: 'All closed' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'completed', label: 'Completed' },
  { value: 'closed_org', label: CLOSED_BY_ORG_LABEL },
  { value: 'cancelled', label: 'Cancelled' },
];

function matchesFilter(task, filter) {
  switch (filter) {
    case 'delivered':
      return task.status === 'delivered';
    case 'completed':
      return task.status === 'completed';
    case 'closed_org':
      return isClosedByOrg(task);
    case 'cancelled':
      return !isClosedByOrg(task) && ['cancelled', 'declined'].includes(task.status);
    default:
      return true;
  }
}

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

function HistorySkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading your delivery history">
      <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="rounded-3xl border border-emerald-300/[0.14] bg-[linear-gradient(160deg,rgba(34,47,41,0.82),rgba(18,26,22,0.78))] p-5 backdrop-blur-xl"
          >
            <div className="skeleton h-4 w-24" />
            <div className="skeleton mt-4 h-8 w-14" />
            <div className="skeleton mt-3 h-3 w-full" />
          </div>
        ))}
      </div>
      <div className="space-y-5">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="rounded-3xl border border-emerald-300/[0.14] bg-[linear-gradient(160deg,rgba(34,47,41,0.82),rgba(18,26,22,0.78))] p-5 backdrop-blur-xl sm:p-6"
          >
            <div className="skeleton h-6 w-64 max-w-full" />
            <div className="skeleton mt-2 h-4 w-44 max-w-full" />
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="skeleton h-20 rounded-2xl" />
              <div className="skeleton h-20 rounded-2xl" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function VolunteerHistoryPage() {
  const { data, loading, error, reload } = useFetch('/api/volunteer/tasks');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);

  // Closed record: my delivered/completed/cancelled tasks plus marketplace
  // deliveries the organization collected directly (closedMarketplaceTasks).
  const closed = useMemo(() => {
    const mine = asArray(data, ['tasks', 'assignments']).map((t) => normalizeTask(t));
    const orgClosed = asArray(data, ['closedMarketplaceTasks']).map((t) =>
      normalizeTask(t, { closedByOrg: true })
    );
    const byId = new Map();
    for (const task of [...mine, ...orgClosed]) {
      if (!task.id) continue;
      const existing = byId.get(task.id);
      if (!existing || (isClosedByOrg(task) && !isClosedByOrg(existing))) byId.set(task.id, task);
    }
    return [...byId.values()].filter((t) =>
      ['delivered', 'completed', 'cancelled', 'declined'].includes(t.status)
    );
  }, [data]);

  const counts = useMemo(() => {
    const result = {};
    for (const { value } of FILTERS) result[value] = closed.filter((t) => matchesFilter(t, value)).length;
    return result;
  }, [closed]);

  const q = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    const list = closed.filter((t) => matchesFilter(t, filter) && matchesSearch(t, q));
    return [...list].sort((a, b) =>
      sort === 'oldest' ? taskSortTime(a) - taskSortTime(b) : taskSortTime(b) - taskSortTime(a)
    );
  }, [closed, filter, q, sort]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [search, filter, sort]);

  const summary = [
    { label: 'Delivered', value: counts.delivered ?? 0, hint: 'Awaiting organization confirmation', icon: faHourglassHalf },
    { label: 'Completed', value: counts.completed ?? 0, hint: 'Confirmed handovers', icon: faCircleCheck },
    { label: CLOSED_BY_ORG_LABEL, value: counts.closed_org ?? 0, hint: 'Closed by the organization itself', icon: faBuilding },
    { label: 'Cancelled', value: counts.cancelled ?? 0, hint: 'Cancelled or declined tasks', icon: faClockRotateLeft },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="Delivery history"
        title="Delivery history"
        description="Your delivered, completed and closed tasks — including deliveries the organization collected directly."
      >
        <Button href="/volunteer/tasks" variant="outline" className="min-h-12 px-5">
          <Icon icon={faTruckFast} className="h-4 w-4" />
          Open active tasks
        </Button>
      </PageHeader>

      {loading && !data ? (
        <HistorySkeleton />
      ) : error && !data ? (
        <ErrorCard message={error} onRetry={() => reload()} />
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {summary.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() =>
                  setFilter(
                    item.label === 'Delivered'
                      ? 'delivered'
                      : item.label === 'Completed'
                        ? 'completed'
                        : item.label === 'Cancelled'
                          ? 'cancelled'
                          : 'closed_org'
                  )
                }
                className="group relative overflow-hidden rounded-3xl border border-emerald-300/[0.14] bg-[linear-gradient(160deg,rgba(34,47,41,0.82),rgba(18,26,22,0.78))] p-4 text-left shadow-[0_18px_44px_-22px_rgba(0,0,0,0.75)] backdrop-blur-xl transition hover:-translate-y-0.5 hover:border-emerald-300/35 active:scale-[0.99] sm:p-5"
                aria-label={`Show ${item.label} tasks`}
              >
                <span
                  className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-300 opacity-70 transition-opacity group-hover:opacity-100"
                  aria-hidden="true"
                />
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[12px] font-semibold leading-snug text-[#A9BAB1]">{item.label}</p>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-300/25 bg-emerald-400/10 text-emerald-300">
                    <Icon icon={item.icon} className="h-4 w-4" />
                  </span>
                </div>
                <p className="num mt-2.5 font-display text-[30px] font-extrabold leading-none tracking-tight text-[#F2F7F4]">
                  {item.value}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-[#A9BAB1]">{item.hint}</p>
              </button>
            ))}
          </div>

          <div className="mb-5 flex flex-col gap-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative w-full sm:max-w-sm">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#A9BAB1]">
                  <Icon icon={faMagnifyingGlass} className="h-4 w-4" />
                </span>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search history, areas, organizations…"
                  aria-label="Search delivery history"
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

              <label className="flex min-h-12 items-center gap-2.5 rounded-2xl border border-emerald-300/[0.14] bg-[rgba(18,26,22,0.72)] px-4 backdrop-blur-xl sm:ml-auto">
                <Icon icon={faArrowDownWideShort} className="h-4 w-4 shrink-0 text-emerald-300" />
                <span className="text-[13px] font-semibold text-[#A9BAB1]">Sort</span>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  aria-label="Sort history"
                  className="min-h-11 bg-transparent py-2 text-sm font-bold text-[#F2F7F4] outline-none [&>option]:bg-[#16201B]"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </label>
            </div>

            <div className="scrollbar-thin flex gap-1.5 overflow-x-auto" role="group" aria-label="Filter history">
              {FILTERS.map(({ value, label }) => {
                const selected = value === filter;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setFilter(value)}
                    className={cn(
                      'inline-flex min-h-12 shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition active:scale-[0.98]',
                      selected
                        ? 'border-transparent bg-gradient-to-r from-emerald-500 to-teal-500 font-bold text-white shadow-[0_10px_24px_-10px_rgba(16,185,129,0.8)]'
                        : 'border-emerald-300/[0.14] bg-[rgba(18,26,22,0.72)] text-[#A9BAB1] backdrop-blur-xl hover:border-emerald-300/35 hover:text-white'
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
          </div>

          {error && data ? (
            <p className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-red-300/30 bg-red-400/10 px-4 py-3 text-sm font-medium text-red-200" role="alert">
              <span className="min-w-0 flex-1">Could not refresh your history: {error} Showing the last loaded list.</span>
              <button type="button" onClick={() => reload({ silent: true })} className="min-h-11 shrink-0 rounded-full px-3 font-bold underline underline-offset-2">
                Try again
              </button>
            </p>
          ) : null}

          {filtered.length === 0 ? (
            <EmptyState
              icon={faClockRotateLeft}
              title={
                search
                  ? 'No history matches your search'
                  : filter === 'closed_org'
                    ? 'No organization-collected deliveries'
                    : closed.length === 0
                      ? 'No completed tasks yet'
                      : 'Nothing in this filter yet'
              }
              description={
                search
                  ? 'Try a different food name, area or organization, or clear the search.'
                  : filter === 'closed_org'
                    ? 'When an organization collects food itself and closes a marketplace delivery, it will be listed here with a clear label.'
                    : 'After you deliver food and mark the task delivered, it is kept here as your delivery record.'
              }
              action={
                search || filter !== 'all' ? (
                  <Button
                    variant="outline"
                    className="min-h-12 px-5"
                    onClick={() => {
                      setSearch('');
                      setFilter('all');
                    }}
                  >
                    Show all history
                  </Button>
                ) : (
                  <Button href="/volunteer/tasks" className="min-h-12 px-5">
                    <Icon icon={faTruckFast} className="h-4 w-4" />
                    View my tasks
                  </Button>
                )
              }
            />
          ) : (
            <>
              <p className="mb-4 px-1 text-[13px] text-[#A9BAB1]" role="status">
                Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of{' '}
                {filtered.length} {filtered.length === 1 ? 'task' : 'tasks'}
                {sort === 'oldest' ? ', oldest first' : ', newest first'}.
              </p>
              <Stagger depKey={`${filter}-${search}-${sort}-${safePage}`} className="space-y-5">
                {visible.map((task) => (
                  <TaskCard key={task.id} task={task} showAction={false} />
                ))}
              </Stagger>

              {pageCount > 1 ? (
                <nav className="mt-7 flex flex-wrap items-center justify-center gap-2" aria-label="History pages">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex min-h-12 items-center gap-1.5 rounded-full border border-emerald-300/[0.14] bg-[rgba(18,26,22,0.72)] px-4 text-sm font-bold text-[#F2F7F4] backdrop-blur-xl transition hover:border-emerald-300/35 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Icon icon={faChevronLeft} className="h-3.5 w-3.5" />
                    Previous
                  </button>
                  {Array.from({ length: pageCount }, (_, i) => i + 1)
                    .filter((n) => n === 1 || n === pageCount || Math.abs(n - safePage) <= 1)
                    .reduce((acc, n, i, arr) => {
                      if (i > 0 && n - arr[i - 1] > 1) acc.push('…');
                      acc.push(n);
                      return acc;
                    }, [])
                    .map((item, i) =>
                      item === '…' ? (
                        <span key={`gap-${i}`} className="px-1 text-[#A9BAB1]" aria-hidden="true">
                          …
                        </span>
                      ) : (
                        <button
                          key={item}
                          type="button"
                          aria-current={item === safePage ? 'page' : undefined}
                          aria-label={`Page ${item}`}
                          onClick={() => setPage(item)}
                          className={cn(
                            'num inline-flex h-12 min-w-12 items-center justify-center rounded-full px-3 text-sm font-extrabold transition active:scale-[0.97]',
                            item === safePage
                              ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-[0_10px_24px_-10px_rgba(16,185,129,0.8)]'
                              : 'border border-emerald-300/[0.14] bg-[rgba(18,26,22,0.72)] text-[#A9BAB1] backdrop-blur-xl hover:border-emerald-300/35 hover:text-white'
                          )}
                        >
                          {item}
                        </button>
                      )
                    )}
                  <button
                    type="button"
                    disabled={safePage >= pageCount}
                    onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                    className="inline-flex min-h-12 items-center gap-1.5 rounded-full border border-emerald-300/[0.14] bg-[rgba(18,26,22,0.72)] px-4 text-sm font-bold text-[#F2F7F4] backdrop-blur-xl transition hover:border-emerald-300/35 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Next
                    <Icon icon={faChevronRight} className="h-3.5 w-3.5" />
                  </button>
                </nav>
              ) : null}
            </>
          )}
        </>
      )}
    </div>
  );
}
