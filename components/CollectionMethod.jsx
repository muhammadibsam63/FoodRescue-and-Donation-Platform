'use client';

import { useState } from 'react';
import { faTruckFast, faUsers } from '@fortawesome/free-solid-svg-icons';
import {
  COLLECTION_METHODS,
  COLLECTION_METHOD_DESCRIPTIONS,
  COLLECTION_METHOD_LABELS,
  normalizeCollectionMethod,
} from '@/lib/constants';
import { apiFetch } from '@/utils/api';
import { cn } from '@/utils/cn';
import Icon from '@/components/ui/Icon';
import Badge from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';

export function CollectionMethodBadge({ method, className }) {
  const value = normalizeCollectionMethod(method);
  return (
    <Badge tone={value === 'organization_direct' ? 'amber' : 'green'} className={className}>
      <Icon icon={value === 'organization_direct' ? faUsers : faTruckFast} className="h-3 w-3" />
      {COLLECTION_METHOD_LABELS[value]}
    </Badge>
  );
}

// Radio-card selector used in the welfare request form.
export function CollectionMethodSelector({ value, onChange, error }) {
  const selected = normalizeCollectionMethod(value);
  return (
    <fieldset>
      <legend className="field-label">How will the food be collected?</legend>
      <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Collection method">
        {COLLECTION_METHODS.map((method) => {
          const active = selected === method;
          return (
            <label
              key={method}
              className={cn(
                'cursor-pointer rounded-2xl border p-4 transition',
                active
                  ? 'border-emerald bg-[#E8F7EF] shadow-soft'
                  : 'border-line bg-white hover:border-emerald/50'
              )}
            >
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="collectionMethod"
                  value={method}
                  checked={active}
                  onChange={() => onChange(method)}
                  className="h-4 w-4 accent-emerald"
                />
                <Icon
                  icon={method === 'organization_direct' ? faUsers : faTruckFast}
                  className="h-4 w-4 text-emerald"
                />
                <span className="text-sm font-bold text-ink">{COLLECTION_METHOD_LABELS[method]}</span>
              </span>
              <span className="mt-2 block text-xs leading-relaxed text-muted">
                {COLLECTION_METHOD_DESCRIPTIONS[method]}
              </span>
            </label>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted">
        You or the donor can change this before the donation is marked ready for pickup.
      </p>
      {error ? <p className="field-error">{error}</p> : null}
    </fieldset>
  );
}

// Change control for donor/welfare pickup views. Locked after ready or
// once a volunteer has claimed the task (server also enforces with 409).
export function CollectionMethodControl({ requestId, method, canChange, onChanged }) {
  const toast = useToast();
  const [value, setValue] = useState(normalizeCollectionMethod(method));
  const [busy, setBusy] = useState(false);
  const current = normalizeCollectionMethod(method);

  async function save(next) {
    setValue(next);
    if (next === current) return;
    setBusy(true);
    try {
      const res = await apiFetch(`/api/requests/${requestId}/collection-method`, {
        method: 'POST',
        body: { collectionMethod: next },
      });
      toast.success('Collection method changed', res.message);
      onChanged?.();
    } catch (err) {
      setValue(current);
      toast.error('Could not change collection method', err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!canChange) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <CollectionMethodBadge method={current} />
        <span className="text-xs text-muted">Locked after ready / volunteer claim</span>
      </span>
    );
  }

  return (
    <label className="inline-flex flex-wrap items-center gap-2 text-xs font-semibold text-muted">
      Collection method
      <select
        aria-label="Collection method"
        value={value}
        disabled={busy}
        onChange={(e) => save(e.target.value)}
        className="min-h-10 rounded-xl border border-line bg-white px-3 text-sm font-semibold text-ink disabled:opacity-60"
      >
        {COLLECTION_METHODS.map((m) => (
          <option key={m} value={m}>
            {COLLECTION_METHOD_LABELS[m]}
          </option>
        ))}
      </select>
      {busy ? <span>Saving…</span> : null}
    </label>
  );
}
