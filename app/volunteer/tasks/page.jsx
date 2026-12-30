'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  faClockRotateLeft,
  faRotateRight,
  faTriangleExclamation,
  faTruckFast,
} from '@fortawesome/free-solid-svg-icons';
import { useFetch } from '@/hooks/useFetch';
import Icon from '@/components/ui/Icon';
import PageHeader from '@/components/dashboard/PageHeader';
import Stagger from '@/components/dashboard/Stagger';
import { ErrorCard } from '@/components/dashboard/blocks';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import Tabs from '@/components/ui/Tabs';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { SearchBar } from '@/components/ui/primitives';
import {
  TaskCard,
  asArray,
  assignmentMeta,
  isLiveTask,
  normalizeTask,
  useTaskAdvance,
} from '@/components/volunteer/ops';

const POLL_MS = 30000;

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
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .includes(q);
}

export default function VolunteerTasksPage() {
  const { data, loading, error, reload } = useFetch('/api/volunteer/tasks');
  const { busyId, advance, act } = useTaskAdvance(reload);
  const [tab, setTab] = useState('active');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // Keep the list fresh while the volunteer is working; silent so the page
  // never flashes a skeleton, and skipped while the tab is hidden.
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      reload({ silent: true });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const tasks = useMemo(() => asArray(data, ['tasks', 'assignments']).map(normalizeTask), [data]);
  const available = useMemo(
    () => asArray(data, ['availableTasks']).map(normalizeTask),
    [data]
  );
  const active = tasks.filter((t) => isLiveTask(t) || t.status === 'delivered');
  const delivered = tasks.filter((t) => ['delivered', 'completed'].includes(t.status));
  const all = useMemo(() => {
    const seen = new Set(tasks.map((t) => t.id));
    return [...available.filter((t) => !seen.has(t.id)), ...tasks];
  }, [available, tasks]);

  const q = search.trim().toLowerCase();
  const visible = (tab === 'available' ? available : tab === 'active' ? active : tab === 'delivered' ? delivered : all).filter(
    (task) => matchesSearch(task, q)
  );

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

  const emptyCopy = search
    ? {
        title: 'No tasks match your search',
        description: 'Try a different food name, area or organization, or check another tab.',
      }
    : tab === 'available'
      ? {
          title: 'No deliveries available right now',
          description:
            'When a welfare organization needs a volunteer for a pickup, the delivery appears here. This list refreshes automatically.',
        }
      : tab === 'active'
        ? {
            title: 'No active tasks',
            description:
              'Accept a delivery from the Available tab, or wait for an organization to assign you one. Your current pickup and delivery steps will show here.',
          }
        : tab === 'delivered'
          ? {
              title: 'No deliveries yet',
              description:
                'After you hand food to an organization and mark the task delivered, it is kept here while the organization confirms handover.',
            }
          : {
              title: 'No tasks yet',
              description:
                'Available deliveries and tasks assigned to you will appear here with collection and delivery details.',
            };

  return (
    <div>
      <PageHeader
        eyebrow="Volunteer tasks"
        title="My tasks"
        description="Accept an available delivery, then update each step: start to pickup, arrived, collected, delivering and delivered. The organization sees your progress."
      >
        <Button variant="outline" className="min-h-11" onClick={refresh} loading={refreshing} disabled={refreshing}>
          {!refreshing ? <Icon icon={faRotateRight} className="h-4 w-4" /> : null}
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      </PageHeader>

      {profilePending ? (
        <p
          className="mb-5 flex items-start gap-2.5 rounded-2xl border border-amberbrand/40 bg-[#FBF3E2] px-4 py-3.5 text-sm leading-relaxed text-[#96690F]"
          role="status"
        >
          <Icon icon={faTriangleExclamation} className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Your volunteer profile is <strong>{String(profileStatus).replaceAll('_', ' ')}</strong>. You can see
            available deliveries, but accepting one may need an approved profile.
          </span>
        </p>
      ) : null}

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          tabs={[
            { value: 'available', label: 'Available', count: available.length },
            { value: 'active', label: 'Active', count: active.length },
            { value: 'delivered', label: 'Delivered', count: delivered.length },
            { value: 'all', label: 'All', count: all.length },
          ]}
          value={tab}
          onChange={setTab}
          className="w-full sm:w-fit"
        />
        <SearchBar
          value={search}
          onChange={setSearch}
          placeholder="Search tasks, areas, organizations…"
          label="Search tasks"
          className="w-full sm:max-w-xs"
        />
      </div>

      {error && data ? (
        <p
          className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-mutedred/40 bg-[#FBEAE7] px-4 py-3 text-sm font-medium text-[#B23A2E]"
          role="alert"
        >
          <Icon icon={faTriangleExclamation} className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">Could not refresh your tasks: {error} Showing the last loaded list.</span>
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
          title={emptyCopy.title}
          description={emptyCopy.description}
          action={
            search ? (
              <Button variant="outline" className="min-h-11" onClick={() => setSearch('')}>
                Clear search
              </Button>
            ) : tab === 'available' ? (
              <Button variant="outline" className="min-h-11" onClick={refresh} loading={refreshing} disabled={refreshing}>
                {!refreshing ? <Icon icon={faRotateRight} className="h-4 w-4" /> : null}
                {refreshing ? 'Refreshing…' : 'Check again'}
              </Button>
            ) : (
              <Button href="/volunteer/history" variant="outline" className="min-h-11">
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
