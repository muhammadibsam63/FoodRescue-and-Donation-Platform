'use client';

// Shared volunteer / distribution UI helpers.
// Readers below are defensive about response shape: the shaped task contract
// ({ id, status, donation, donor, organization, volunteer, ... }), flat
// records, nested { assignment, donation, request, organization } records,
// and the common list envelopes ({ tasks }, { assignments }, bare arrays)
// all work, so older pages keep rendering while the backend evolves.

import { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  faBoxOpen,
  faBuilding,
  faChevronDown,
  faClipboardCheck,
  faHandHoldingHeart,
  faUsers,
  faCalendarCheck,
  faCircleCheck,
  faClock,
  faFlag,
  faKey,
  faCamera,
  faLocationDot,
  faLock,
  faMap,
  faPhone,
  faRoute,
  faTriangleExclamation,
  faTruckFast,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { categoryImage, unitLabel } from '@/lib/constants';
import { formatNumber, formatQuantity, formatShortDateTime, relativeTime, timeUntil } from '@/utils/format';
import { cn } from '@/utils/cn';
import Icon from '@/components/ui/Icon';
import Button from '@/components/ui/Button';
import Badge from '@/components/ui/Badge';
import FoodImage from '@/components/ui/FoodImage';
import { apiFetch } from '@/utils/api';
import { OtpBoxes, QrScanner } from '@/components/pickup/verifyUi';
import { useToast } from '@/components/ui/Toast';
import { InfoTile, ProgressSteps } from '@/components/dashboard/blocks';

// Leaflet is heavy and only needed once a volunteer opens the route map.
const PickupRouteMap = dynamic(() => import('@/components/map/PickupRouteMap'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[280px] items-center justify-center rounded-2xl border border-line bg-soft text-sm font-medium text-muted" role="status">
      Loading route map…
    </div>
  ),
});

export function asArray(data, keys = []) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  for (const key of ['items', 'results', 'data', 'records']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

export function pick(obj, ...keys) {
  for (const key of keys) {
    const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), obj);
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

export function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function validCoords(coords) {
  if (!coords || typeof coords !== 'object') return null;
  const lat = Number(coords.lat);
  const lng = Number(coords.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

/* ---------------- Assignment status flow ----------------
   available -> (claim) -> accepted -> on_the_way -> arrived -> collected
   -> delivering -> arrived_dropoff -> delivered (awaiting the organization
   confirming handover) -> completed. `assigned` is the organization-assigned
   entry point into the same flow; `cancelled`/`declined` are closed. */

export const ASSIGNMENT_FLOW = [
  'available',
  'assigned',
  'accepted',
  'on_the_way',
  'arrived',
  'collected',
  'delivering',
  'arrived_dropoff',
  'delivered',
  'completed',
];

export const ASSIGNMENT_META = {
  available: { label: 'Available', tone: 'amber', next: 'accepted', action: 'Accept delivery', done: 'Delivery accepted' },
  assigned: { label: 'Assigned', tone: 'amber', next: 'accepted', action: 'Accept delivery', done: 'Delivery accepted' },
  pending: { label: 'Assigned', tone: 'amber', next: 'accepted', action: 'Accept delivery', done: 'Delivery accepted' },
  accepted: { label: 'Accepted', tone: 'green', next: 'on_the_way', action: 'Start to pickup', done: 'On the way to pickup' },
  on_the_way: { label: 'On the way to pickup', tone: 'mint', next: 'arrived', action: 'Arrived at pickup', done: 'Marked as arrived at pickup' },
  arrived: { label: 'Arrived at pickup', tone: 'mint', next: 'collected', action: 'Food collected', done: 'Food marked collected' },
  collected: { label: 'Collected', tone: 'dark', next: 'delivering', action: 'Start delivery', done: 'Delivery started' },
  delivering: { label: 'Delivering', tone: 'mint', next: 'arrived_dropoff', action: 'Arrived at drop-off', done: 'Marked as arrived at drop-off' },
  arrived_dropoff: {
    label: 'Arrived at drop-off',
    tone: 'mint',
    next: 'delivered',
    action: 'Mark delivered — awaiting organization confirmation',
    done: 'Marked delivered. Waiting for the organization to confirm.',
  },
  delivered: { label: 'Awaiting confirmation', tone: 'amber', next: null, action: null, done: 'Awaiting confirmation' },
  completed: { label: 'Completed', tone: 'dark', next: null, action: null, done: 'Completed' },
  cancelled: { label: 'Cancelled', tone: 'red', next: null, action: null, done: 'Cancelled' },
  declined: { label: 'Declined', tone: 'red', next: null, action: null, done: 'Declined' },
};

// A task a volunteer is actively working (excludes the open `available` pool
// only in the sense that history/overview treat it as not-yet-closed; pages
// that need the strict split filter on status themselves).
export function isActiveTask(task) {
  return !['delivered', 'completed', 'cancelled', 'declined'].includes(task?.status);
}

export const LIVE_STATUSES = ['assigned', 'accepted', 'on_the_way', 'arrived', 'collected', 'delivering', 'arrived_dropoff'];
export const PRE_COLLECTED_STATUSES = ['assigned', 'accepted', 'on_the_way', 'arrived'];

export function isLiveTask(task) {
  return LIVE_STATUSES.includes(task?.status);
}

export const CLOSED_BY_ORG_LABEL = 'Organization collected directly';

// A marketplace task the organization closed by collecting the food itself
// (backend: closedMarketplaceTasks[] / closureType). Not a volunteer
// failure and never actionable.
export function isClosedByOrg(task) {
  // closureType 'donation_closed' (donation cancelled/expired) is a
  // different closure and must never be labelled as an org self-pickup.
  if (task?.closureType) return task.closureType === 'organization_self_pickup';
  return Boolean(task?.closedByOrg);
}

export function isDonationClosed(task) {
  return task?.closureType === 'donation_closed';
}

// Volunteer task categories used by the tasks tabs / history filters.
// `delivered` (handed over, awaiting organization confirmation) is also
// the pending-confirmation set; `collected` means the food is in hand.
export const COLLECTED_STATUSES = ['collected', 'delivering', 'arrived_dropoff'];

export function taskInCategory(task, category) {
  if (!task) return false;
  switch (category) {
    case 'available':
      return task.status === 'available';
    case 'active':
      return isLiveTask(task);
    case 'collected':
      return COLLECTED_STATUSES.includes(task.status);
    case 'delivered':
      return ['delivered', 'completed'].includes(task.status);
    case 'pending':
      return task.status === 'delivered';
    case 'completed':
      return task.status === 'completed';
    case 'cancelled':
      return isClosedByOrg(task) || ['cancelled', 'declined'].includes(task.status);
    case 'closed_org':
      return isClosedByOrg(task);
    case 'all':
      return true;
    default:
      return false;
  }
}

// Best timestamp for ordering / "recent activity": the moment the task last
// changed state, falling back to assignment/creation time.
export function taskSortTime(task) {
  const value =
    task?.closedAt ||
    task?.handoverConfirmedAt ||
    task?.deliveredAt ||
    task?.cancelledAt ||
    task?.updatedAt ||
    task?.assignedAt ||
    task?.createdAt;
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? time : 0;
}

export function sortTasksByDeadline(tasks) {
  return [...tasks].sort((a, b) => {
    const da = a.deadline ? new Date(a.deadline).getTime() : Infinity;
    const db = b.deadline ? new Date(b.deadline).getTime() : Infinity;
    if (da !== db) return da - db;
    return taskSortTime(b) - taskSortTime(a);
  });
}

function isToday(value) {
  if (!value) return false;
  const d = new Date(value);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  );
}

// Overview metrics: prefer the backend `metrics` object when present and
// fall back to honest counts derived from the task lists (never invented).
// successRate may arrive as a percent (85) or a fraction (0.85); null when
// there is nothing to rate yet so the UI can show a dash instead of 0%.
export function volunteerMetrics(data, tasks = [], available = []) {
  const m = data?.metrics && typeof data.metrics === 'object' ? data.metrics : {};
  const count = (category) => tasks.filter((t) => taskInCategory(t, category)).length;
  const completed = count('completed');
  // Mirrors the backend: closures (org self-pickup / donation closed) do
  // not hurt the success rate; delivered counts delivered + completed.
  const closedOwn = tasks.filter(
    (t) => !t.closureType && ['cancelled', 'declined'].includes(t.status)
  ).length;
  const deliveredTotal = count('delivered');
  const fallbackRate =
    deliveredTotal + closedOwn > 0 ? Math.round((deliveredTotal / (deliveredTotal + closedOwn)) * 100) : null;
  let successRate = fallbackRate;
  if (m.successRate != null && Number.isFinite(Number(m.successRate))) {
    const raw = Number(m.successRate);
    successRate = Math.round(raw > 0 && raw <= 1 ? raw * 100 : raw);
  }
  const pickMetric = (key, fallback) =>
    m[key] != null && Number.isFinite(Number(m[key])) ? Number(m[key]) : fallback;
  return {
    available: pickMetric('available', available.length),
    active: pickMetric('active', count('active')),
    completed: pickMetric('completed', completed),
    delivered: pickMetric('delivered', count('delivered')),
    pendingConfirmations: pickMetric('pendingConfirmations', count('pending')),
    collected: pickMetric('collected', count('collected')),
    todayCompleted: pickMetric(
      'todayCompleted',
      tasks.filter(
        (t) =>
          ['delivered', 'completed'].includes(t.status) &&
          (isToday(t.handoverConfirmedAt) || isToday(t.deliveredAt) || isToday(t.updatedAt))
      ).length
    ),
    successRate,
    totalMine: pickMetric('totalMine', tasks.length),
  };
}

export function assignmentMeta(status) {
  return (
    ASSIGNMENT_META[status] || {
      label: String(status || 'assigned').replaceAll('_', ' '),
      tone: 'slate',
      next: null,
      action: null,
      done: 'Updated',
    }
  );
}

export function normalizeIssue(raw = {}) {
  return {
    id: pick(raw, '_id', 'id'),
    type: pick(raw, 'issueType', 'type') || 'other',
    message: pick(raw, 'message', 'note', 'description') || '',
    status: pick(raw, 'status') || (raw.resolvedAt ? 'resolved' : 'open'),
    createdAt: pick(raw, 'createdAt', 'reportedAt', 'at'),
    resolvedAt: pick(raw, 'resolvedAt'),
    reportedBy: pick(raw, 'reportedByName', 'reportedBy.name', 'reporterName', 'byRole') || null,
  };
}

export function openIssues(task) {
  return (task?.issueReports || []).filter((issue) => !['resolved', 'closed'].includes(issue.status));
}

export function issueTypeLabel(type) {
  return { pickup: 'Pickup issue', delivery: 'Delivery issue', other: 'Other issue' }[type] || 'Issue';
}

export function normalizeTask(raw = {}, options = {}) {
  const assignment = raw.assignment || raw;
  const donation = raw.donation || assignment.donation || {};
  const request = raw.request || assignment.request || {};
  const org = raw.organization || assignment.organization || request.organization || {};
  const donor = raw.donor || assignment.donor || request.donor || {};
  const volunteer = raw.volunteer || assignment.volunteer || {};
  const status = pick(assignment, 'status') || pick(raw, 'status') || 'assigned';
  const quantity = pick(request, 'requestedQuantity', 'quantity') ?? pick(donation, 'quantity') ?? pick(assignment, 'quantity');
  const unit = pick(donation, 'quantityUnit', 'unit') || pick(assignment, 'quantityUnit', 'unit') || 'servings';
  const estimatedDistanceKm = pick(assignment, 'estimatedDistanceKm') ?? pick(raw, 'estimatedDistanceKm');
  const estimatedDurationMin = pick(assignment, 'estimatedDurationMin') ?? pick(raw, 'estimatedDurationMin');
  return {
    raw,
    id: pick(assignment, '_id', 'id', 'assignmentId') || pick(raw, '_id', 'id', 'assignmentId'),
    requestId:
      pick(assignment, 'requestId', 'request._id', 'request.id') ||
      pick(raw, 'requestId') ||
      pick(request, '_id', 'id'),
    status,
    statusLabel: pick(assignment, 'statusLabel') || pick(raw, 'statusLabel') || null,
    source: pick(assignment, 'source') || pick(raw, 'source') || null,
    title: pick(donation, 'title') || pick(assignment, 'donationTitle', 'title') || 'Food donation pickup',
    category: pick(donation, 'category'),
    imageUrl: pick(donation, 'imageUrl', 'image'),
    quantity,
    unit,
    pickupAddress:
      pick(donation, 'pickupAddress', 'address') || pick(assignment, 'pickupAddress', 'pickupLocation') || null,
    pickupArea: pick(donation, 'pickupArea', 'area') || pick(assignment, 'pickupArea', 'area') || 'Karachi',
    dropAddress:
      pick(org, 'address') || pick(assignment, 'dropAddress', 'deliveryAddress', 'dropoffAddress') || null,
    dropArea:
      pick(org, 'area') || pick(assignment, 'dropArea', 'dropoffArea', 'deliveryArea') || pick(raw, 'dropoffArea') || null,
    orgName: pick(org, 'orgName', 'name') || pick(assignment, 'organizationName', 'orgName') || 'Welfare organization',
    orgContactPerson: pick(org, 'contactPerson', 'contactName') || null,
    donorName: pick(donor, 'name') || pick(donation, 'donorName') || pick(assignment, 'donorName') || 'FoodBridge donor',
    contactName:
      pick(request, 'pickupContactName') ||
      pick(assignment, 'pickupContact.name') ||
      pick(raw, 'pickupContact.name') ||
      pick(donor, 'name') ||
      pick(assignment, 'contactName') ||
      null,
    contactPhone:
      pick(request, 'pickupContactPhone') ||
      pick(assignment, 'pickupContact.phone') ||
      pick(raw, 'pickupContact.phone') ||
      pick(donor, 'phone') ||
      pick(assignment, 'contactPhone', 'donorPhone') ||
      null,
    orgPhone: pick(org, 'phone') || pick(assignment, 'organizationPhone', 'orgPhone') || null,
    volunteerName: pick(volunteer, 'name') || pick(assignment, 'volunteerName') || null,
    volunteerPhone: pick(volunteer, 'phone') || pick(assignment, 'volunteerPhone') || null,
    windowStart: pick(donation, 'pickupWindowStart') || pick(assignment, 'pickupWindowStart', 'scheduledAt'),
    windowEnd: pick(donation, 'pickupWindowEnd') || pick(assignment, 'pickupWindowEnd', 'dueAt'),
    deadline: pick(assignment, 'deadline', 'dueAt') || pick(raw, 'deadline') || null,
    pickupInstructions:
      pick(assignment, 'pickupInstructions') || pick(raw, 'pickupInstructions') || null,
    deliveryInstructions:
      pick(assignment, 'deliveryInstructions') || pick(raw, 'deliveryInstructions') || null,
    estimatedDistanceKm: estimatedDistanceKm == null ? null : num(estimatedDistanceKm, NaN),
    estimatedDurationMin: estimatedDurationMin == null ? null : num(estimatedDurationMin, NaN),
    issueReports: asArray(assignment, ['issueReports', 'issues']).length
      ? asArray(assignment, ['issueReports', 'issues']).map(normalizeIssue)
      : asArray(raw, ['issueReports', 'issues']).map(normalizeIssue),
    handoverConfirmedAt: pick(assignment, 'handoverConfirmedAt') || pick(raw, 'handoverConfirmedAt') || null,
    pickupCoords: validCoords(pick(assignment, 'pickupCoords') || pick(raw, 'pickupCoords')),
    dropoffCoords: validCoords(pick(assignment, 'dropoffCoords') || pick(raw, 'dropoffCoords')),
    history: Array.isArray(assignment.history) ? assignment.history : Array.isArray(raw.history) ? raw.history : [],
    notes:
      pick(donation, 'specialInstructions') ||
      pick(assignment, 'notes', 'instructions') ||
      pick(request, 'collectionNotes') ||
      null,
    closureType: pick(assignment, 'closureType') || pick(raw, 'closureType') || null,
    closedByOrg: Boolean(
      (pick(assignment, 'closureType') || pick(raw, 'closureType')) === 'organization_self_pickup' ||
        (options.closedByOrg &&
          (pick(assignment, 'closureType') || pick(raw, 'closureType')) !== 'donation_closed')
    ),
    cancelReason: pick(assignment, 'cancelReason') || pick(raw, 'cancelReason') || null,
    collectionMethod: pick(assignment, 'collectionMethod') || pick(raw, 'collectionMethod') || null,
    correctionNote: pick(assignment, 'correctionNote') || pick(raw, 'correctionNote') || null,
    deliveredAt: pick(assignment, 'deliveredAt') || pick(raw, 'deliveredAt') || null,
    cancelledAt: pick(assignment, 'cancelledAt') || pick(raw, 'cancelledAt') || null,
    closedAt:
      pick(assignment, 'closedAt', 'cancelledAt', 'handoverConfirmedAt', 'completedAt') ||
      pick(raw, 'closedAt', 'cancelledAt', 'handoverConfirmedAt', 'completedAt') ||
      null,
    createdAt: pick(assignment, 'createdAt') || pick(raw, 'createdAt') || null,
    assignedAt: pick(assignment, 'assignedAt', 'createdAt') || pick(raw, 'createdAt'),
    updatedAt: pick(assignment, 'updatedAt', 'deliveredAt', 'completedAt'),
  };
}

// Condensed 5-stage progress; the badge carries the exact stage.
const STEP_LABELS = ['Accepted', 'Collected', 'Delivering', 'Delivered', 'Completed'];
const STEP_INDEX = {
  available: 0,
  assigned: 0,
  pending: 0,
  accepted: 1,
  on_the_way: 1,
  arrived: 1,
  collected: 2,
  delivering: 3,
  arrived_dropoff: 3,
  delivered: 4,
  completed: 5,
};

export function taskSteps(status) {
  const index = STEP_INDEX[status];
  if (index === undefined) {
    // Cancelled/declined/closed: stages were skipped, not failed —
    // neutral grey chips, no red crosses and no 0% progress.
    return STEP_LABELS.map((label) => ({ label, state: 'skipped' }));
  }
  return STEP_LABELS.map((label, i) => ({
    label,
    state: i < index ? 'done' : i === index ? 'current' : 'todo',
  }));
}

export function OpsBadge({ status, label, className, closedByOrg = false, closureType = null }) {
  const meta = assignmentMeta(status);
  const text = closedByOrg
    ? CLOSED_BY_ORG_LABEL
    : closureType === 'donation_closed'
      ? 'Donation closed'
      : ASSIGNMENT_META[status]
        ? meta.label
        : label || meta.label;
  const tone = closedByOrg
    ? 'amber'
    : closureType === 'donation_closed' || ['cancelled', 'declined'].includes(status)
      ? 'slate'
      : meta.tone;
  return (
    <Badge tone={tone} className={cn('shrink-0 capitalize', className)}>
      {text}
    </Badge>
  );
}

export function formatEstimate(task) {
  const parts = [];
  if (Number.isFinite(task?.estimatedDistanceKm)) {
    parts.push(
      task.estimatedDistanceKm < 1
        ? `${Math.round(task.estimatedDistanceKm * 1000)} m`
        : `${task.estimatedDistanceKm.toFixed(1)} km`
    );
  }
  if (Number.isFinite(task?.estimatedDurationMin) && task.estimatedDurationMin > 0) {
    const mins = Math.round(task.estimatedDurationMin);
    parts.push(mins >= 60 ? `about ${Math.floor(mins / 60)} hr ${mins % 60 ? `${mins % 60} min` : ''}`.trim() : `about ${mins} min`);
  }
  return parts.join(' · ');
}

function directionsUrl(coords) {
  return `https://www.google.com/maps/dir/?api=1&destination=${coords.lat},${coords.lng}`;
}

const ACTION_COPY = {
  claim: { title: 'Delivery accepted', fallback: 'This delivery is now yours. Start to the pickup when you are ready.', error: 'Could not accept this delivery' },
  reject: { title: 'Delivery rejected', fallback: 'This delivery was removed from your available list.', error: 'Could not reject this delivery' },
  release: { title: 'Task released', fallback: 'The task is available for another volunteer.', error: 'Could not release this task' },
  issue: { title: 'Issue reported', fallback: 'The organization and admin team can see your report.', error: 'Could not report the issue' },
};

// Default action runner used when a page does not pass onAction: performs the
// PATCH itself with toast feedback, then notifies via onChanged.
async function runTaskAction(task, action, payload, toast, onChanged) {
  const copy = ACTION_COPY[action] || { title: 'Task updated', fallback: '', error: 'Could not update this task' };
  try {
    const res = await apiFetch('/api/volunteer/tasks', {
      method: 'PATCH',
      body: { assignmentId: task.id, action, ...(payload || {}) },
    });
    toast.success(copy.title, res.message || copy.fallback);
    await onChanged?.({ silent: true });
    return true;
  } catch (err) {
    toast.error(copy.error, err.message);
    return false;
  }
}

export function TaskCard({ task, busyId, onAdvance, onAction, onChanged, showAction = true }) {
  const toast = useToast();
  const meta = assignmentMeta(task.status);
  const [mapOpen, setMapOpen] = useState(false);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [verifyDone, setVerifyDone] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [localBusy, setLocalBusy] = useState('');
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueType, setIssueType] = useState(task.status === 'delivering' || task.status === 'arrived_dropoff' ? 'delivery' : 'pickup');
  const [issueMessage, setIssueMessage] = useState('');

  const busyAction =
    localBusy ||
    (busyId && String(busyId).startsWith(`${task.id}:`) ? String(busyId).slice(String(task.id).length + 1) : '');
  const advancing = busyId === task.id || busyAction === 'claim';
  const anyBusy = Boolean(busyId) || Boolean(localBusy) || verifying;
  const live = isLiveTask(task);
  const closedByOrg = isClosedByOrg(task);
  const canRelease = PRE_COLLECTED_STATUSES.includes(task.status);
  const canReport = live || task.status === 'delivered';
  const hasCoords = Boolean(task.pickupCoords || task.dropoffCoords);
  const estimate = formatEstimate(task);
  const open = openIssues(task);
  const deadlinePast = task.deadline && new Date(task.deadline).getTime() < Date.now() && live;
  const windowText =
    task.windowStart || task.windowEnd
      ? `${task.windowStart ? formatShortDateTime(task.windowStart) : ''}${task.windowEnd ? ` – ${formatShortDateTime(task.windowEnd)}` : ''}`
      : 'Window shared by the organization';

  async function act(action, payload) {
    if (onAction) return onAction(task, action, payload);
    setLocalBusy(action);
    try {
      return await runTaskAction(task, action, payload, toast, onChanged);
    } finally {
      setLocalBusy('');
    }
  }

  async function runVerify(body) {
    setVerifying(true);
    setVerifyError('');
    try {
      const res = await apiFetch('/api/pickups/verify', { method: 'POST', body });
      setVerifyDone(true);
      toast.success('Pickup code verified', res.message || 'Now tap "Food collected" to confirm you have the food.');
      setCode('');
      setScannerOpen(false);
      await onChanged?.({ silent: true });
    } catch (err) {
      setVerifyError(err.message);
      toast.error('Code not verified', err.message);
    } finally {
      setVerifying(false);
    }
  }

  async function verifyCode(event) {
    event.preventDefault();
    const trimmed = code.trim();
    if (trimmed.length !== 6) {
      setVerifyError('Enter the full 6-digit pickup code shown by the donor.');
      return;
    }
    if (!task.requestId) {
      setVerifyError('Pickup reference missing. Refresh your tasks and try again.');
      return;
    }
    await runVerify({ requestId: task.requestId, code: trimmed });
  }

  async function verifyScanned(parsed) {
    if (parsed.code) {
      setScannerOpen(false);
      setCode(parsed.code);
      setVerifyError('');
      toast.success('QR code scanned', 'Now tap Verify pickup.');
      return;
    }
    await runVerify({ token: parsed.token, requestId: task.requestId || undefined });
  }

  async function submitIssue(event) {
    event.preventDefault();
    const message = issueMessage.trim();
    if (!message) {
      toast.error('Describe the issue', 'Write a short message so the organization knows what happened.');
      return;
    }
    const ok = await act('issue', { issueType, message });
    if (ok !== false) {
      setIssueMessage('');
      setIssueOpen(false);
    }
  }

  const instructions = [
    task.pickupInstructions ? { label: 'Pickup instructions', text: task.pickupInstructions } : null,
    task.deliveryInstructions ? { label: 'Delivery instructions', text: task.deliveryInstructions } : null,
    task.notes && task.notes !== task.pickupInstructions && task.notes !== task.deliveryInstructions
      ? { label: 'Donor instructions', text: task.notes }
      : null,
  ].filter(Boolean);

  return (
    <article className="card min-w-0 overflow-hidden transition hover:shadow-lift">
      <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-start">
        <span className="relative hidden h-24 w-24 shrink-0 overflow-hidden rounded-2xl bg-emerald-50 sm:block">
          <FoodImage src={task.imageUrl || categoryImage(task.category)} alt={task.title} sizes="96px" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-display text-[18px] font-bold text-ink">{task.title}</h3>
              <p className="mt-0.5 text-xs text-muted">
                {task.quantity != null ? `${formatQuantity(task.quantity, unitLabel(task.unit))} · ` : ''}
                {closedByOrg
                  ? `Closed ${taskSortTime(task) ? relativeTime(new Date(taskSortTime(task)).toISOString()) : ''}`.trim()
                  : task.status === 'available'
                    ? 'Open delivery — accept it to see the exact pickup address'
                    : task.status === 'completed' && task.handoverConfirmedAt
                      ? `Completed ${relativeTime(task.handoverConfirmedAt)}`
                      : task.status === 'delivered' && task.deliveredAt
                        ? `Delivered ${relativeTime(task.deliveredAt)}`
                        : task.assignedAt
                          ? `Assigned ${relativeTime(task.assignedAt)}`
                          : 'Volunteer pickup task'}
              </p>
            </div>
            <OpsBadge status={task.status} label={task.statusLabel} closedByOrg={closedByOrg} closureType={task.closureType} />
          </div>

          {(task.deadline || estimate) && showAction ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {task.deadline ? (
                <span
                  className={cn(
                    'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold',
                    deadlinePast
                      ? 'border-mutedred/40 bg-[#FBEAE7] text-[#B23A2E]'
                      : 'border-emerald-100 bg-mint/70 text-softemerald'
                  )}
                >
                  <Icon icon={faClock} className="h-3.5 w-3.5" />
                  {deadlinePast ? 'Deadline passed' : 'Deliver by'} {formatShortDateTime(task.deadline)}
                  {!deadlinePast && timeUntil(task.deadline) ? ` · ${timeUntil(task.deadline)}` : ''}
                </span>
              ) : null}
              {estimate ? (
                <span className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-xs font-bold text-ink">
                  <Icon icon={faRoute} className="h-3.5 w-3.5 text-emerald" />
                  {estimate} <span className="font-medium text-muted">(estimate)</span>
                </span>
              ) : null}
            </div>
          ) : null}

          {closedByOrg || isDonationClosed(task) || ['cancelled', 'declined'].includes(task.status) ? (
            <p
              className={cn(
                'mt-4 flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-[13px] leading-relaxed',
                closedByOrg
                  ? 'border-amberbrand/40 bg-[#FBF3E2] text-[#7A5A12]'
                  : 'border-line bg-soft/70 text-cream'
              )}
              role="status"
            >
              <Icon
                icon={closedByOrg ? faBuilding : faCircleCheck}
                className={cn('mt-0.5 h-4 w-4 shrink-0', closedByOrg ? 'text-[#96690F]' : 'text-softemerald')}
              />
              <span>
                <strong className="font-bold">
                  {closedByOrg
                    ? 'Organization collected directly — no volunteer delivery was needed.'
                    : isDonationClosed(task)
                      ? 'Donation closed — no volunteer delivery was needed.'
                      : task.status === 'declined'
                        ? 'This task was declined — no delivery was completed.'
                        : 'This task was cancelled — no delivery was completed.'}
                </strong>{' '}
                {closedByOrg
                  ? 'The organization picked this food up itself, so this delivery was closed.'
                  : isDonationClosed(task)
                    ? 'This donation is no longer available for pickup, so the task was closed. No action is needed from you.'
                    : 'This task is closed and no action is needed from you.'}
                {task.cancelReason ? ` ${task.cancelReason}` : ''}
                {task.correctionNote ? (
                  <span className="mt-1 block font-semibold">{task.correctionNote}</span>
                ) : null}
              </span>
            </p>
          ) : (
            <ProgressSteps steps={taskSteps(task.status)} className="mt-4" />
          )}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <InfoTile
              icon={faLocationDot}
              label="Collect from"
              value={
                task.pickupAddress ||
                (task.status === 'available'
                  ? `${task.pickupArea}, Karachi (exact address after you accept)`
                  : `${task.pickupArea}, Karachi`)
              }
              sub={task.donorName ? `Donor: ${task.donorName}` : null}
            />
            <InfoTile
              icon={faBuilding}
              label="Deliver to"
              value={task.orgName}
              sub={
                [task.dropAddress || (task.dropArea ? `${task.dropArea}, Karachi` : 'Address shared by the organization'),
                 task.orgContactPerson ? `Contact: ${task.orgContactPerson}` : null]
                  .filter(Boolean)
                  .join(' · ')
              }
            />
            <InfoTile icon={faCalendarCheck} label="Pickup window" value={windowText} />
            <InfoTile
              icon={faPhone}
              label="Contact"
              value={task.contactPhone ? task.contactName || task.donorName : task.orgContactPerson || task.orgName}
              sub={
                task.contactPhone ||
                task.orgPhone ||
                (task.status === 'available' ? 'Phone shared after you accept' : 'Phone shared after assignment')
              }
            />
          </div>

          {instructions.map((item) => (
            <p key={item.label} className="mt-3 rounded-2xl border border-line bg-canvas px-4 py-3 text-[13px] leading-relaxed text-muted">
              <span className="font-semibold text-ink">{item.label}: </span>
              {item.text}
            </p>
          ))}

          {open.length ? (
            <div className="mt-3 rounded-2xl border border-amberbrand/40 bg-[#FBF3E2] px-4 py-3" role="status">
              <p className="flex items-center gap-1.5 text-[13px] font-bold text-[#96690F]">
                <Icon icon={faTriangleExclamation} className="h-3.5 w-3.5" />
                {open.length} open issue{open.length === 1 ? '' : 's'} on this task
              </p>
              <ul className="mt-1.5 space-y-1 text-[13px] leading-relaxed text-muted">
                {open.map((issue, i) => (
                  <li key={issue.id || i}>
                    <span className="font-semibold text-ink">{issueTypeLabel(issue.type)}: </span>
                    {issue.message}
                    {issue.createdAt ? <span className="text-xs"> · {relativeTime(issue.createdAt)}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {task.status === 'available' ? (
            <p className="mt-3 flex items-start gap-2 rounded-2xl border border-line bg-canvas px-4 py-3 text-[13px] leading-relaxed text-muted" role="status">
              <Icon icon={faLock} className="mt-0.5 h-4 w-4 shrink-0 text-emerald" />
              Privacy: only the pickup area is shown before you accept. The exact address and phone number
              are shared with you after you accept this delivery.
            </p>
          ) : null}
          {task.status === 'delivered' ? (
            <p className="mt-3 flex items-start gap-2 rounded-2xl border border-emerald-100 bg-mint/60 px-4 py-3 text-[13px] leading-relaxed text-softemerald" role="status">
              <Icon icon={faClock} className="mt-0.5 h-4 w-4 shrink-0" />
              You marked this delivered. The organization still needs to confirm handover before the task is completed.
            </p>
          ) : null}
          {task.status === 'completed' && task.handoverConfirmedAt ? (
            <p className="mt-3 flex items-start gap-2 rounded-2xl border border-emerald-100 bg-mint/60 px-4 py-3 text-[13px] leading-relaxed text-softemerald" role="status">
              <Icon icon={faCircleCheck} className="mt-0.5 h-4 w-4 shrink-0" />
              Handover confirmed by the organization {relativeTime(task.handoverConfirmedAt)}. Thank you.
            </p>
          ) : null}

          {showAction && hasCoords && !closedByOrg && !isDonationClosed(task) ? (
            <div className="mt-4">
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-12 px-4"
                  aria-expanded={mapOpen}
                  onClick={() => setMapOpen((v) => !v)}
                >
                  <Icon icon={faMap} className="h-4 w-4" />
                  {mapOpen ? 'Hide route map' : 'Show route map'}
                </Button>
                {task.pickupCoords ? (
                  <a
                    href={directionsUrl(task.pickupCoords)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-12 items-center gap-2 rounded-full border border-line bg-graphite px-4 text-[13px] font-semibold text-ivory transition hover:border-gold/50 hover:text-gold"
                  >
                    <Icon icon={faLocationDot} className="h-4 w-4 text-emerald" />
                    Directions to pickup
                  </a>
                ) : null}
                {task.dropoffCoords ? (
                  <a
                    href={directionsUrl(task.dropoffCoords)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-12 items-center gap-2 rounded-full border border-line bg-graphite px-4 text-[13px] font-semibold text-ivory transition hover:border-gold/50 hover:text-gold"
                  >
                    <Icon icon={faBuilding} className="h-4 w-4 text-emerald" />
                    Directions to drop-off
                  </a>
                ) : null}
              </div>
              {mapOpen ? (
                <div className="mt-3">
                  <PickupRouteMap
                    pickup={task.pickupCoords}
                    pickupLabel={task.pickupAddress ? `Pickup: ${task.pickupAddress}` : `Pickup area: ${task.pickupArea}`}
                    destination={task.dropoffCoords}
                    destinationLabel={`Drop-off: ${task.orgName}${task.dropArea ? `, ${task.dropArea}` : ''}`}
                    height={280}
                    privacyNote={task.pickupAddress ? '' : undefined}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {showAction && task.status === 'arrived' ? (
            <form
              onSubmit={verifyCode}
              className="relative mt-4 overflow-hidden rounded-3xl bg-gradient-to-br from-forest-900 via-forest to-emerald p-5 text-white shadow-lift"
            >
              <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-fresh/25 blur-2xl" aria-hidden="true" />
              <div className="relative">
                <p className="flex items-center gap-2 text-sm font-bold text-white">
                  <Icon icon={faKey} className="h-4 w-4 text-emerald-50" />
                  Verify pickup handover
                  <span className="num ml-auto text-xs font-semibold text-white/60">{code.length}/6</span>
                </p>
                <p className="mt-1 text-[13px] leading-relaxed text-white/75">
                  Ask the donor for the 6-digit code or scan their QR. You can mark the food collected only after
                  verification succeeds.
                </p>
                <div className="mt-4">
                  <OtpBoxes
                    value={code}
                    onChange={(next) => {
                      setCode(next);
                      setVerifyError('');
                    }}
                    disabled={verifying || verifyDone}
                    invalid={!!verifyError}
                    idPrefix={`pickup-code-${task.id}`}
                  />
                </div>
                {verifyError ? (
                  <p className="mt-3 flex items-start gap-2 rounded-2xl border border-danger/50 bg-danger/15 px-4 py-3 text-sm leading-relaxed text-white" role="alert">
                    <Icon icon={faTriangleExclamation} className="mt-0.5 h-4 w-4 shrink-0" />
                    {verifyError}
                  </p>
                ) : null}
                {verifyDone ? (
                  <p className="mt-3 flex items-start gap-2 rounded-2xl border border-fresh/50 bg-fresh/15 px-4 py-3 text-sm font-semibold leading-relaxed text-white" role="status">
                    <Icon icon={faCircleCheck} className="mt-0.5 h-4 w-4 shrink-0" />
                    Pickup verified. Now tap &quot;Food collected&quot;.
                  </p>
                ) : null}
                {scannerOpen ? (
                  <div className="mt-3">
                    <QrScanner onScan={verifyScanned} onClose={() => setScannerOpen(false)} />
                  </div>
                ) : null}
                <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                  <Button type="submit" size="sm" className="min-h-12 flex-1 px-5" loading={verifying} disabled={verifying || verifyDone || code.length !== 6}>
                    {verifying ? 'Verifying…' : verifyDone ? 'Verified' : 'Verify pickup'}
                  </Button>
                  {!scannerOpen ? (
                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      disabled={verifying || verifyDone}
                      className="flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold text-white ring-1 ring-white/30 transition hover:bg-white/10 disabled:opacity-60"
                    >
                      <Icon icon={faCamera} className="h-4 w-4" />
                      Scan QR
                    </button>
                  ) : null}
                </div>
              </div>
            </form>
          ) : null}
        </div>
      </div>

      {showAction ? (
        <div className="border-t border-line bg-soft/60 px-5 py-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex min-w-0 flex-1 items-center gap-2 text-[13px] font-medium text-muted">
              <Icon
                icon={task.status === 'completed' ? faCircleCheck : faTruckFast}
                className="h-4 w-4 shrink-0 text-emerald"
              />
              {meta.next
                ? 'Update the status at each step so the organization can follow your progress.'
                : closedByOrg
                  ? 'Closed by the organization — no action needed from you.'
                  : task.status === 'cancelled' || task.status === 'declined'
                    ? 'This task is closed.'
                  : task.status === 'delivered'
                    ? 'Waiting for the organization to confirm handover.'
                    : 'Delivery completed. Thank you for helping.'}
            </p>
            {meta.next && (onAdvance || task.status === 'available') ? (
              <Button
                size="sm"
                className="h-auto min-h-12 whitespace-normal px-5 py-2 text-center leading-snug"
                loading={advancing}
                disabled={anyBusy}
                aria-busy={advancing}
                onClick={() => (onAdvance ? onAdvance(task) : act('claim'))}
              >
                {!advancing ? <Icon icon={faTruckFast} className="h-4 w-4 shrink-0" /> : null}
                {advancing ? 'Updating…' : meta.action}
              </Button>
            ) : null}
          </div>

          {(task.status === 'available' || canRelease || canReport) && !confirmRelease && !issueOpen ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {task.status === 'available' ? (
                <Button
                  variant="dangerSoft"
                  size="sm"
                  className="min-h-12 px-4"
                  loading={busyAction === 'reject'}
                  disabled={anyBusy}
                  onClick={() => act('reject')}
                >
                  {busyAction === 'reject' ? 'Rejecting…' : 'Reject'}
                </Button>
              ) : null}
              {canRelease ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-12 px-4"
                  disabled={anyBusy}
                  onClick={() => setConfirmRelease(true)}
                >
                  Release task
                </Button>
              ) : null}
              {canReport ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-12 px-4"
                  disabled={anyBusy}
                  aria-expanded={issueOpen}
                  onClick={() => setIssueOpen(true)}
                >
                  <Icon icon={faFlag} className="h-4 w-4" />
                  Report issue
                </Button>
              ) : null}
            </div>
          ) : null}

          {confirmRelease ? (
            <div className="mt-3 rounded-2xl border border-amberbrand/40 bg-[#FBF3E2] px-4 py-3" role="alert">
              <p className="text-[13px] font-semibold leading-relaxed text-ink">
                Release this task? It will go back to the available list for another volunteer.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button
                  variant="dangerSoft"
                  size="sm"
                  className="min-h-12 px-4"
                  loading={busyAction === 'release'}
                  disabled={anyBusy}
                  onClick={async () => {
                    const ok = await act('release');
                    if (ok !== false) setConfirmRelease(false);
                  }}
                >
                  {busyAction === 'release' ? 'Releasing…' : 'Yes, release task'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-12 px-4"
                  disabled={anyBusy}
                  onClick={() => setConfirmRelease(false)}
                >
                  Keep task
                </Button>
              </div>
            </div>
          ) : null}

          {issueOpen ? (
            <form onSubmit={submitIssue} className="mt-3 rounded-2xl border border-line bg-graphite px-4 py-4">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-sm font-bold text-ink">
                  <Icon icon={faFlag} className="h-4 w-4 text-emerald" />
                  Report an issue
                </p>
                <button
                  type="button"
                  onClick={() => setIssueOpen(false)}
                  disabled={anyBusy}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted transition hover:bg-canvas hover:text-ink disabled:opacity-50"
                  aria-label="Close issue form"
                >
                  <Icon icon={faXmark} className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-[180px_1fr]">
                <div>
                  <label htmlFor={`issue-type-${task.id}`} className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-muted">
                    Issue type
                  </label>
                  <span className="relative block">
                    <select
                      id={`issue-type-${task.id}`}
                      value={issueType}
                      onChange={(e) => setIssueType(e.target.value)}
                      disabled={anyBusy}
                      className="min-h-12 w-full cursor-pointer appearance-none rounded-xl border border-line bg-graphite px-3 pr-9 text-sm font-medium text-ink outline-none transition hover:border-emerald/40 focus:border-emerald focus:ring-4 focus:ring-emerald/10 disabled:opacity-60"
                    >
                      <option value="pickup">Pickup issue</option>
                      <option value="delivery">Delivery issue</option>
                      <option value="other">Other</option>
                    </select>
                    <Icon icon={faChevronDown} className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-softemerald" />
                  </span>
                </div>
                <div>
                  <label htmlFor={`issue-message-${task.id}`} className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-muted">
                    What happened?
                  </label>
                  <textarea
                    id={`issue-message-${task.id}`}
                    value={issueMessage}
                    onChange={(e) => setIssueMessage(e.target.value)}
                    rows={3}
                    maxLength={500}
                    placeholder="Example: Donor is not answering the phone."
                    disabled={anyBusy}
                    className="w-full rounded-xl border border-line bg-graphite px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-emerald focus:ring-4 focus:ring-emerald/10 disabled:opacity-60"
                  />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="submit"
                  size="sm"
                  className="min-h-12 px-5"
                  loading={busyAction === 'issue'}
                  disabled={anyBusy || !issueMessage.trim()}
                >
                  {busyAction === 'issue' ? 'Sending…' : 'Send report'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-12 px-4"
                  disabled={anyBusy}
                  onClick={() => setIssueOpen(false)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

/* ---------------- Volunteers ---------------- */

export const VOLUNTEER_META = {
  pending: { label: 'Pending approval', tone: 'amber' },
  approved: { label: 'Approved', tone: 'green' },
  active: { label: 'Approved', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
  suspended: { label: 'Suspended', tone: 'red' },
};

export function normalizeVolunteer(raw = {}) {
  const profile = raw.volunteerProfile || raw.profile || {};
  const user = raw.user || raw;
  const status =
    pick(raw, 'volunteerStatus', 'approvalStatus', 'status') ||
    pick(profile, 'status', 'approvalStatus') ||
    (raw.accountStatus === 'suspended' || user.accountStatus === 'suspended' ? 'suspended' : 'pending');
  return {
    raw,
    id: pick(raw, '_id', 'id', 'volunteerId', 'userId') || pick(user, '_id', 'id'),
    name: pick(user, 'name') || pick(raw, 'name') || 'Volunteer',
    email: pick(user, 'email') || pick(raw, 'email') || '',
    phone: pick(profile, 'phone') || pick(raw, 'phone') || pick(user, 'phone') || '',
    area: pick(profile, 'area') || pick(raw, 'area') || '',
    vehicleType: pick(profile, 'vehicleType', 'vehicle') || pick(raw, 'vehicleType', 'vehicle') || '',
    availability: pick(profile, 'availability') || pick(raw, 'availability') || '',
    status,
    tasksCompleted: num(pick(raw, 'tasksCompleted', 'completedTasks', 'deliveries') ?? pick(profile, 'tasksCompleted')),
    activeTasks: num(pick(raw, 'activeTasks', 'openTasks')),
    joinedAt: pick(raw, 'createdAt', 'joinedAt') || pick(user, 'createdAt'),
  };
}

export function VolunteerBadge({ status }) {
  const meta = VOLUNTEER_META[status] || { label: String(status || 'pending').replaceAll('_', ' '), tone: 'slate' };
  return (
    <Badge tone={meta.tone} className="capitalize">
      {meta.label}
    </Badge>
  );
}

/* ---------------- Distributions ---------------- */

export const DISTRIBUTION_METHODS = [
  { value: 'community_kitchen', label: 'Community kitchen' },
  { value: 'door_to_door', label: 'Door to door' },
  { value: 'distribution_point', label: 'Distribution point' },
  { value: 'partner_organization', label: 'Partner organization' },
  { value: 'other', label: 'Other' },
];

export function methodLabel(value) {
  return DISTRIBUTION_METHODS.find((m) => m.value === value)?.label || String(value || '—').replaceAll('_', ' ');
}

export function normalizeDistribution(raw = {}) {
  const donation = raw.donation || {};
  const org = raw.organization || {};
  const quantity = num(pick(raw, 'quantity', 'quantityDistributed', 'distributedQuantity', 'amount'), NaN);
  const total = num(
    pick(raw, 'totalQuantity', 'collectedQuantity', 'receivedQuantity') ?? pick(donation, 'quantity'),
    NaN
  );
  const remainingRaw = pick(raw, 'remainingQuantity', 'remaining');
  const remaining = remainingRaw != null ? num(remainingRaw, NaN) : Number.isFinite(total) && Number.isFinite(quantity) ? Math.max(0, total - quantity) : NaN;
  return {
    raw,
    id: pick(raw, '_id', 'id'),
    title: pick(donation, 'title') || pick(raw, 'donationTitle', 'title') || 'Food distribution',
    category: pick(donation, 'category') || pick(raw, 'category'),
    imageUrl: pick(donation, 'imageUrl') || pick(raw, 'imageUrl'),
    orgName: pick(org, 'orgName', 'name') || pick(raw, 'organizationName', 'orgName') || '',
    quantity,
    total,
    remaining,
    unit: pick(raw, 'quantityUnit', 'unit') || pick(donation, 'quantityUnit', 'unit') || 'servings',
    beneficiaries: num(pick(raw, 'beneficiaries', 'beneficiaryCount', 'peopleServed', 'distributedCount'), NaN),
    location: pick(raw, 'location', 'distributionLocation', 'area', 'address') || '',
    method: pick(raw, 'method', 'distributionMethod') || '',
    notes: pick(raw, 'notes', 'distributionNotes') || '',
    isPartial: Boolean(pick(raw, 'isPartial', 'partial')) || (Number.isFinite(remaining) && remaining > 0),
    status: pick(raw, 'status') || (Number.isFinite(remaining) && remaining > 0 ? 'partial' : 'completed'),
    createdAt: pick(raw, 'distributedAt', 'createdAt'),
    recordedBy: pick(raw, 'recordedByName', 'recordedBy.name') || '',
  };
}

export function DistributionCard({ record, showOrg = false }) {
  const pct =
    Number.isFinite(record.total) && record.total > 0 && Number.isFinite(record.quantity)
      ? Math.min(100, Math.round((record.quantity / record.total) * 100))
      : null;
  return (
    <article className="card p-5 transition hover:shadow-lift sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <span className="relative hidden h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-emerald-50 sm:block">
          <FoodImage src={record.imageUrl || categoryImage(record.category)} alt={record.title} sizes="64px" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-display text-[17px] font-bold text-ink">{record.title}</h3>
              <p className="mt-0.5 text-xs text-muted">
                {showOrg && record.orgName ? `${record.orgName} · ` : ''}
                {record.createdAt ? formatShortDateTime(record.createdAt) : 'Distribution record'}
                {record.recordedBy ? ` · Recorded by ${record.recordedBy}` : ''}
              </p>
            </div>
            <Badge tone={record.isPartial ? 'amber' : 'dark'}>
              {record.isPartial ? 'Partial distribution' : 'Fully distributed'}
            </Badge>
          </div>

          <dl className="mt-4 grid gap-2.5 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-line bg-soft/60 px-3.5 py-2.5">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Icon icon={faBoxOpen} className="h-3.5 w-3.5 text-emerald" /> Distributed
              </dt>
              <dd className="num mt-0.5 font-semibold text-ink">
                {Number.isFinite(record.quantity) ? formatQuantity(record.quantity, unitLabel(record.unit)) : '—'}
              </dd>
            </div>
            <div className="rounded-xl border border-line bg-soft/60 px-3.5 py-2.5">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Icon icon={faClipboardCheck} className="h-3.5 w-3.5 text-emerald" /> Remaining
              </dt>
              <dd className="num mt-0.5 font-semibold text-ink">
                {Number.isFinite(record.remaining) ? formatQuantity(record.remaining, unitLabel(record.unit)) : '—'}
              </dd>
            </div>
            <div className="rounded-xl border border-line bg-soft/60 px-3.5 py-2.5">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Icon icon={faUsers} className="h-3.5 w-3.5 text-emerald" /> Beneficiaries
              </dt>
              <dd className="num mt-0.5 font-semibold text-ink">
                {Number.isFinite(record.beneficiaries) ? formatNumber(record.beneficiaries) : '—'}
              </dd>
            </div>
            <div className="rounded-xl border border-line bg-soft/60 px-3.5 py-2.5">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Icon icon={faHandHoldingHeart} className="h-3.5 w-3.5 text-emerald" /> Method
              </dt>
              <dd className="mt-0.5 font-semibold capitalize text-ink">{methodLabel(record.method)}</dd>
            </div>
          </dl>

          {pct != null ? (
            <div className="mt-4">
              <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
                <span>
                  {formatQuantity(record.quantity, unitLabel(record.unit))} of{' '}
                  {formatQuantity(record.total, unitLabel(record.unit))} distributed
                </span>
                <span className="num text-softemerald">{pct}%</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Share distributed">
                <div className="h-full rounded-full bg-gradient-to-r from-goldmuted via-gold to-emeralddeep transition-[width] duration-700" style={{ width: `${pct}%` }} />
              </div>
            </div>
          ) : null}

          {record.location ? (
            <p className="mt-3 flex items-center gap-1.5 text-[13px] text-muted">
              <Icon icon={faLocationDot} className="h-3.5 w-3.5 shrink-0 text-emerald" />
              {record.location}
            </p>
          ) : null}
          {record.notes ? <p className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-muted">{record.notes}</p> : null}
        </div>
      </div>
    </article>
  );
}


/* Advance one assignment to its next status, or run a named action
   (claim / reject / release / issue), with loading + toast feedback.
   Contract: PATCH /api/volunteer/tasks { assignmentId, status } or
   { assignmentId, action, issueType?, message? }. A 409 (for example
   marking collected before the pickup code is verified) surfaces its
   server message in the error toast. */
export function useTaskAdvance(reload) {
  const toast = useToast();
  const [busyId, setBusyId] = useState('');

  async function act(task, action, payload) {
    if (busyId) return false;
    setBusyId(`${task.id}:${action}`);
    try {
      return await runTaskAction(task, action, payload, toast, reload);
    } finally {
      setBusyId('');
    }
  }

  async function advance(task) {
    const meta = assignmentMeta(task.status);
    if (!meta.next || busyId) return;
    if (task.status === 'available') {
      await act(task, 'claim');
      return;
    }
    setBusyId(task.id);
    try {
      const res = await apiFetch('/api/volunteer/tasks', {
        method: 'PATCH',
        body: { assignmentId: task.id, status: meta.next },
      });
      toast.success(meta.done, res.message || `"${task.title}" is now ${assignmentMeta(meta.next).label.toLowerCase()}.`);
      await reload?.({ silent: true });
    } catch (err) {
      toast.error('Could not update task', err.message);
    } finally {
      setBusyId('');
    }
  }
  return { busyId, advance, act };
}
