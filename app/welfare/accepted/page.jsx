'use client';

import { useState } from 'react';
import {
  faBookOpen,
  faCalendarCheck,
  faClock,
  faHandHoldingHeart,
  faLocationDot,
  faPhone,
  faCircleCheck,
  faQrcode,
  faRotateRight,
  faShieldHalved,
  faTriangleExclamation,
  faTruckFast,
  faUser,
} from '@fortawesome/free-solid-svg-icons';
import { useFetch } from '@/hooks/useFetch';
import { categoryImage, normalizeCollectionMethod, unitLabel } from '@/lib/constants';
import { formatQuantity, formatShortDateTime, relativeTime, timeUntil } from '@/utils/format';
import Icon from '@/components/ui/Icon';
import PageHeader from '@/components/dashboard/PageHeader';
import Stagger from '@/components/dashboard/Stagger';
import { ErrorCard, InfoTile, ProgressSteps } from '@/components/dashboard/blocks';
import Button from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Badge';
import EmptyState from '@/components/ui/EmptyState';
import FoodImage from '@/components/ui/FoodImage';
import { TableSkeleton } from '@/components/ui/Skeleton';
import AssignVolunteer from '@/components/welfare/AssignVolunteer';
import {
  OpsBadge,
  asArray,
  issueTypeLabel,
  normalizeTask,
  openIssues,
  taskSteps,
} from '@/components/volunteer/ops';
import { apiFetch } from '@/utils/api';
import { useToast } from '@/components/ui/Toast';
import { CollectionMethodBadge, CollectionMethodControl } from '@/components/CollectionMethod';

function stepsFor(d) {
  const ready = ['ready_for_pickup', 'picked_up', 'completed'].includes(d?.status);
  const pickedUp = ['picked_up', 'completed'].includes(d?.status);
  const completed = d?.status === 'completed';
  return [
    { label: 'Request accepted', state: 'done' },
    { label: 'Ready for pickup', state: ready ? 'done' : 'current' },
    { label: 'Pickup verified', state: pickedUp ? 'done' : ready ? 'current' : 'todo' },
    { label: 'Distribution recorded', state: completed ? 'done' : pickedUp ? 'current' : 'todo' },
  ];
}


// Volunteer delivery tracking for this organization: who is carrying each
// accepted donation, what stage it is at, any open issues, and the handover
// confirmation once the volunteer marks it delivered.
function VolunteerDeliveriesSection() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch('/api/welfare/assignments');
  const [busyId, setBusyId] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [handoverForms, setHandoverForms] = useState({});
  const handoverForm = (task) =>
    handoverForms[task.id] || { receivedQuantity: task.quantity ?? '', receivedCondition: 'good', handoverNotes: '' };
  const setHandoverField = (task, field, value) =>
    setHandoverForms((prev) => ({ ...prev, [task.id]: { ...handoverForm(task), [field]: value } }));
  const assignments = asArray(data, ['assignments', 'deliveries', 'tasks']).map(normalizeTask);

  async function refresh() {
    setRefreshing(true);
    try {
      await reload({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }

  async function confirmHandover(task) {
    if (busyId) return;
    setBusyId(task.id);
    try {
      const form = handoverForm(task);
      const res = await apiFetch('/api/welfare/assignments', {
        method: 'PATCH',
        body: {
          assignmentId: task.id,
          action: 'confirm_handover',
          receivedQuantity: form.receivedQuantity === '' ? undefined : Number(form.receivedQuantity),
          receivedCondition: form.receivedCondition,
          handoverNotes: form.handoverNotes,
        },
      });
      toast.success('Handover confirmed', res.message || `"${task.title}" is now completed. Thank you.`);
      await reload({ silent: true });
    } catch (err) {
      toast.error('Could not confirm handover', err.message);
    } finally {
      setBusyId('');
    }
  }

  return (
    <section aria-label="Volunteer deliveries" className="mb-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-ink">Volunteer deliveries</h2>
          <p className="mt-0.5 text-[13px] text-muted">
            Follow each volunteer pickup and confirm handover when the food reaches you.
          </p>
        </div>
        <Button variant="outline" size="sm" className="min-h-11" onClick={refresh} loading={refreshing} disabled={refreshing}>
          {!refreshing ? <Icon icon={faRotateRight} className="h-4 w-4" /> : null}
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {loading && !data ? (
        <TableSkeleton rows={2} cols={3} />
      ) : error && !data ? (
        <ErrorCard message={error} onRetry={() => reload()} />
      ) : assignments.length === 0 ? (
        <div className="card px-5 py-6 text-center sm:px-6" role="status">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-mint text-softemerald">
            <Icon icon={faTruckFast} className="h-5 w-5" />
          </span>
          <p className="mt-3 text-sm font-semibold text-ink">No volunteer deliveries yet</p>
          <p className="mx-auto mt-1 max-w-md text-[13px] leading-relaxed text-muted">
            When a volunteer accepts or is assigned one of your accepted donations, the delivery stage appears here.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {error ? (
            <p className="rounded-2xl border border-mutedred/40 bg-[#FBEAE7] px-4 py-3 text-sm font-medium text-[#B23A2E]" role="alert">
              Could not refresh deliveries: {error} Showing the last loaded list.
            </p>
          ) : null}
          {assignments.map((task) => {
            const issues = openIssues(task);
            const busy = busyId === task.id;
            return (
              <article key={task.id} className="card overflow-hidden transition hover:shadow-lift">
                <div className="p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-display text-[17px] font-bold text-ink">{task.title}</h3>
                      <p className="mt-0.5 text-xs text-muted">
                        {task.quantity != null ? `${formatQuantity(task.quantity, unitLabel(task.unit))} · ` : ''}
                        From {task.donorName}
                        {task.pickupArea ? ` · ${task.pickupArea}` : ''}
                      </p>
                    </div>
                    <OpsBadge status={task.status} label={task.statusLabel} />
                  </div>

                  <ProgressSteps steps={taskSteps(task.status)} className="mt-4" />

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <InfoTile
                      icon={faUser}
                      label="Volunteer"
                      value={task.volunteerName || (task.status === 'available' ? 'Waiting for a volunteer' : 'Volunteer assigned')}
                      sub={task.volunteerPhone || (task.status === 'available' ? 'No volunteer has accepted this delivery yet.' : 'Phone not shared on this profile.')}
                    />
                    <InfoTile
                      icon={faClock}
                      label="Delivery deadline"
                      value={task.deadline ? formatShortDateTime(task.deadline) : 'No deadline set'}
                      sub={task.deadline ? timeUntil(task.deadline) : null}
                    />
                  </div>

                  {issues.length ? (
                    <div className="mt-4 rounded-2xl border border-amberbrand/40 bg-[#FBF3E2] px-4 py-3" role="alert">
                      <p className="flex items-center gap-1.5 text-[13px] font-bold text-[#96690F]">
                        <Icon icon={faTriangleExclamation} className="h-3.5 w-3.5" />
                        {issues.length} open issue{issues.length === 1 ? '' : 's'} reported
                      </p>
                      <ul className="mt-1.5 space-y-1 text-[13px] leading-relaxed text-muted">
                        {issues.map((issue, i) => (
                          <li key={issue.id || i}>
                            <span className="font-semibold text-ink">{issueTypeLabel(issue.type)}: </span>
                            {issue.message}
                            {issue.createdAt ? <span className="text-xs"> · {relativeTime(issue.createdAt)}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {task.status === 'completed' && task.handoverConfirmedAt ? (
                    <p className="mt-4 flex items-start gap-2 rounded-2xl border border-emerald-100 bg-mint/60 px-4 py-3 text-[13px] leading-relaxed text-softemerald" role="status">
                      <Icon icon={faCircleCheck} className="mt-0.5 h-4 w-4 shrink-0" />
                      Handover confirmed {relativeTime(task.handoverConfirmedAt)}. This delivery is completed.
                    </p>
                  ) : null}
                </div>

                {task.status === 'delivered' ? (
                  <div className="border-t border-line bg-soft/60 px-5 py-4 sm:px-6">
                    <p className="text-[13px] font-medium leading-relaxed text-muted">
                      The volunteer marked this delivered. Confirm only after your team has received the food.
                    </p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      <label className="text-xs font-semibold text-ink">
                        Received quantity ({task.unit || 'servings'})
                        <input type="number" min="0" step="any" className="field-input mt-1 min-h-11 w-full"
                          value={handoverForm(task).receivedQuantity}
                          onChange={(e) => setHandoverField(task, 'receivedQuantity', e.target.value)} />
                      </label>
                      <label className="text-xs font-semibold text-ink">
                        Food condition
                        <select className="field-input mt-1 min-h-11 w-full" value={handoverForm(task).receivedCondition}
                          onChange={(e) => setHandoverField(task, 'receivedCondition', e.target.value)}>
                          <option value="good">Good</option>
                          <option value="partial">Partial / less than expected</option>
                          <option value="damaged">Damaged / unsafe</option>
                        </select>
                      </label>
                      <label className="text-xs font-semibold text-ink">
                        Notes (optional)
                        <input type="text" maxLength={500} className="field-input mt-1 min-h-11 w-full"
                          placeholder="Anything to record?"
                          value={handoverForm(task).handoverNotes}
                          onChange={(e) => setHandoverField(task, 'handoverNotes', e.target.value)} />
                      </label>
                    </div>
                    <div className="mt-3 flex justify-end">
                    <Button
                      size="sm"
                      className="min-h-11 px-5"
                      loading={busy}
                      disabled={Boolean(busyId)}
                      aria-busy={busy}
                      onClick={() => confirmHandover(task)}
                    >
                      {!busy ? <Icon icon={faCircleCheck} className="h-4 w-4" /> : null}
                      {busy ? 'Confirming…' : 'Confirm handover'}
                    </Button>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function WelfareAcceptedPage() {
  const { data, loading, error, reload } = useFetch('/api/requests?status=approved&limit=50');
  const volunteersFetch = useFetch('/api/welfare/volunteers');
  const requests = data?.requests || [];
  const volunteers = asArray(volunteersFetch.data, ['volunteers', 'items']);

  return (
    <div>
      <PageHeader
        eyebrow="Accepted donations"
        title="Accepted donations"
        description="Donations your organization can collect. The exact pickup address and donor contact are shown here only for your organization."
      >
        <Button href="/welfare/pickups" variant="outline" className="min-h-11">
          <Icon icon={faTruckFast} className="h-4 w-4" />
          Pickup management
        </Button>
      </PageHeader>

      <VolunteerDeliveriesSection />

      {loading ? (
        <TableSkeleton rows={3} cols={3} />
      ) : error ? (
        <ErrorCard message={error} onRetry={() => reload()} />
      ) : requests.length === 0 ? (
        <EmptyState
          icon={faHandHoldingHeart}
          title="No accepted donations yet"
          description="When a donor accepts one of your requests, the donation appears here with the full pickup address, collection window and donor contact."
          action={
            <Button href="/welfare/browse">
              <Icon icon={faBookOpen} className="h-4 w-4" />
              Browse available food
            </Button>
          }
        />
      ) : (
        <Stagger className="space-y-5">
          {requests.map((r) => {
            const d = r.donation;
            const v = r.verification;
            const ready = d?.status === 'ready_for_pickup';
            const pickedUp = d?.status === 'picked_up';
            const completed = d?.status === 'completed';
            return (
              <article key={r._id} className="card overflow-hidden transition hover:shadow-lift">
                <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-start">
                  <span className="relative hidden h-24 w-24 shrink-0 overflow-hidden rounded-2xl bg-emerald-50 sm:block">
                    <FoodImage src={d?.imageUrl || categoryImage(d?.category)} alt={d?.title || 'Donation'} sizes="96px" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-display text-[18px] font-bold text-ink">{d?.title || 'Donation'}</h3>
                        <p className="mt-0.5 text-xs text-muted">
                          Accepted {r.respondedAt ? relativeTime(r.respondedAt) : ''} · You requested{' '}
                          {formatQuantity(r.requestedQuantity, unitLabel(d?.quantityUnit || ''))}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <StatusBadge status={d?.status} />
                        <CollectionMethodBadge method={r.collectionMethod} />
                        {ready && d?.pickupWindowEnd ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-softemerald">
                            <Icon icon={faClock} className="h-3 w-3" />
                            {timeUntil(d.pickupWindowEnd)}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <ProgressSteps steps={stepsFor(d)} className="mt-4" />

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <InfoTile
                        icon={faLocationDot}
                        label="Pickup address"
                        value={d?.pickupAddress || `${d?.pickupArea || 'Karachi'} (address unlocked after acceptance)`}
                      />
                      <InfoTile
                        icon={faCalendarCheck}
                        label="Pickup window"
                        value={d ? `${formatShortDateTime(d.pickupWindowStart)} – ${formatShortDateTime(d.pickupWindowEnd)}` : '—'}
                        sub={d?.pickupWindowEnd ? timeUntil(d.pickupWindowEnd) : null}
                      />
                      <InfoTile
                        icon={faUser}
                        label="Donor"
                        value={r.donorContact?.name || d?.donorName || 'FoodBridge donor'}
                        sub={r.donorContact?.phone || 'Donor phone is not available on this profile.'}
                      />
                      <InfoTile
                        icon={faPhone}
                        label="Our pickup contact"
                        value={`${r.pickupContactName} · ${r.pickupContactPhone}`}
                        sub={r.vehicleType ? `Transport: ${r.vehicleType}` : null}
                      />
                    </div>

                    {d?.specialInstructions ? (
                      <p className="mt-4 rounded-2xl border border-line bg-canvas px-4 py-3 text-[13px] leading-relaxed text-muted">
                        <span className="font-semibold text-ink">Donor instructions: </span>
                        {d.specialInstructions}
                      </p>
                    ) : null}
                    {r.collectionNotes ? (
                      <p className="mt-2.5 text-[13px] leading-relaxed text-muted">
                        <span className="font-semibold text-ink">Your collection plan: </span>
                        {r.collectionNotes}
                      </p>
                    ) : null}
                    {r.donorResponseNote ? (
                      <p className="mt-2 text-[13px] leading-relaxed text-muted">
                        <span className="font-semibold text-ink">Donor note: </span>
                        {r.donorResponseNote}
                      </p>
                    ) : null}
                    <div className="mt-3">
                      <CollectionMethodControl
                        requestId={r._id}
                        method={r.collectionMethod}
                        canChange={d?.status === 'accepted'}
                        onChanged={() => reload()}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-soft/60 px-5 py-4 sm:px-6">
                  <div className="flex min-w-0 items-start gap-2.5 text-[13px] leading-relaxed text-muted">
                    <Icon icon={faShieldHalved} className="mt-0.5 h-4 w-4 shrink-0 text-emerald" />
                    <span>
                      {d?.status === 'accepted' && 'Waiting for the donor to mark it ready and generate the one-time pickup code.'}
                      {ready &&
                        (normalizeCollectionMethod(r.collectionMethod) === 'volunteer_delivery'
                          ? 'Volunteer delivery selected — the assigned volunteer verifies the code at pickup.'
                          : v && ['active', 'expired'].includes(v.status)
                            ? 'Donor marked it ready. Your organization collects directly: verify the pickup with the code or QR at handover.'
                            : 'The donation is ready for pickup.')}
                      {pickedUp && 'Pickup verified. Record how the food was distributed to complete the donation.'}
                      {completed && 'Completed. Distribution was recorded.'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button href="/welfare/pickups" variant="outline" size="sm" className="min-h-10">
                      Pickup management
                    </Button>
                    {d?.status === 'ready_for_pickup' &&
                    normalizeCollectionMethod(r.collectionMethod) === 'organization_direct' ? (
                      <Button href="/welfare/verify" size="sm" className="min-h-10">
                        <Icon icon={faQrcode} className="h-4 w-4" />
                        Verify pickup
                      </Button>
                    ) : null}
                    {pickedUp ? (
                      <Button href="/welfare/distribution" size="sm" className="min-h-10">
                        Record distribution
                      </Button>
                    ) : null}
                  </div>
                </div>

                {!['picked_up', 'completed', 'cancelled', 'expired'].includes(d?.status) &&
                normalizeCollectionMethod(r.collectionMethod) === 'volunteer_delivery' ? (
                  <AssignVolunteer
                    request={r}
                    volunteers={volunteers}
                    loading={volunteersFetch.loading}
                    error={volunteersFetch.error}
                    onReload={() => volunteersFetch.reload()}
                    onAssigned={() => reload({ silent: true })}
                  />
                ) : null}
              </article>
            );
          })}
        </Stagger>
      )}
    </div>
  );
}
