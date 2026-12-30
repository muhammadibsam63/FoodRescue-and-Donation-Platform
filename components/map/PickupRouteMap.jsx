'use client';

import { useEffect, useState } from 'react';
import {
  faBuilding,
  faLocationCrosshairs,
  faLocationDot,
  faRoute,
} from '@fortawesome/free-solid-svg-icons';
import LocationMap from './LocationMap';
import { routeEndpoints, formatDistance } from '@/lib/geo';
import Icon from '@/components/ui/Icon';
import Button from '@/components/ui/Button';

// Pickup -> destination route map. Pass AREA-LEVEL pickup coordinates
// (publicDonationCoords) unless the viewer is a party to an approved request
// who already has the exact address. The road route comes from the public
// OSRM demo router, fetched in the browser with a timeout; when OSRM is
// unreachable the map falls back to a clearly labelled straight-line guide.
// Distances/durations are estimates, never live traffic. Renders an honest
// empty state when either end is unknown — never invents a route.

const OSRM_TIMEOUT_MS = 8000;

function usableCoords(coords) {
  return coords && Number.isFinite(Number(coords.lat)) && Number.isFinite(Number(coords.lng)) ? coords : null;
}

function directionsUrl(coords) {
  return `https://www.google.com/maps/dir/?api=1&destination=${coords.lat},${coords.lng}`;
}

function formatDuration(minutes) {
  const mins = Math.max(1, Math.round(minutes));
  if (mins < 60) return `about ${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rest = mins % 60;
  return rest ? `about ${hrs} hr ${rest} min` : `about ${hrs} hr`;
}

export default function PickupRouteMap({
  pickup,
  pickupLabel = 'Pickup area (approximate)',
  destination,
  destinationLabel = 'Destination organization area',
  height = 300,
  className = '',
  privacyNote,
  showNavigation = true,
  showMyLocation = true,
}) {
  const route = routeEndpoints(pickup, destination);
  const from = route?.from || null;
  const to = route?.to || null;
  // road: null while loading, { path, distanceKm, durationMin } on success,
  // false when OSRM failed and the straight-line fallback is in use.
  const [road, setRoad] = useState(null);
  const [ownLocation, setOwnLocation] = useState(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');

  const fromKey = from ? `${from.lat},${from.lng}` : '';
  const toKey = to ? `${to.lat},${to.lng}` : '';

  useEffect(() => {
    if (!fromKey || !toKey) {
      setRoad(false);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OSRM_TIMEOUT_MS);
    setRoad(null);
    const [fromLat, fromLng] = fromKey.split(',');
    const [toLat, toLng] = toKey.split(',');
    fetch(
      `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`,
      { signal: controller.signal }
    )
      .then((res) => {
        if (!res.ok) throw new Error(`OSRM ${res.status}`);
        return res.json();
      })
      .then((data) => {
        const best = data?.routes?.[0];
        const coordinates = best?.geometry?.coordinates;
        if (!Array.isArray(coordinates) || coordinates.length < 2) throw new Error('No route');
        setRoad({
          path: coordinates.map(([lng, lat]) => [lat, lng]),
          distanceKm: Number(best.distance) / 1000,
          durationMin: Number(best.duration) / 60,
        });
      })
      .catch(() => setRoad(false))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fromKey, toKey]);

  function useMyLocation() {
    setLocationError('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError('Your browser does not support location. Use the directions buttons instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        setOwnLocation({ lat: position.coords.latitude, lng: position.coords.longitude });
      },
      (err) => {
        setLocating(false);
        setLocationError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was denied, so your position is not shown. You can allow location in your browser settings, or use the directions buttons.'
            : 'Your location could not be found right now. Use the directions buttons instead.'
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  if (!route) {
    return (
      <div className={className}>
        <div
          className="flex items-center justify-center rounded-2xl border border-dashed border-line bg-soft px-6 text-center text-sm text-muted"
          style={{ height }}
          role="status"
        >
          Route preview needs both a pickup location and a drop-off location. One of them is not available for this task yet.
        </div>
        {showNavigation && (usableCoords(pickup) || usableCoords(destination)) ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {usableCoords(pickup) ? (
              <a
                href={directionsUrl(pickup)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-graphite px-4 text-[13px] font-semibold text-ivory transition hover:border-gold/50 hover:text-gold"
              >
                <Icon icon={faLocationDot} className="h-4 w-4 text-emerald" />
                Directions to pickup
              </a>
            ) : null}
            {usableCoords(destination) ? (
              <a
                href={directionsUrl(destination)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-graphite px-4 text-[13px] font-semibold text-ivory transition hover:border-gold/50 hover:text-gold"
              >
                <Icon icon={faBuilding} className="h-4 w-4 text-emerald" />
                Directions to drop-off
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  const markers = [
    { ...route.from, label: pickupLabel, type: 'pickup' },
    { ...route.to, label: destinationLabel, type: 'destination' },
    ...(ownLocation ? [{ ...ownLocation, label: 'Your location', type: 'volunteer' }] : []),
  ];

  return (
    <div className={className}>
      <LocationMap
        markers={markers}
        route={{
          from: route.from,
          to: route.to,
          label: road
            ? `Road route estimate: ${road.distanceKm.toFixed(1)} km, ${formatDuration(road.durationMin)}`
            : `Pickup to destination: about ${formatDistance(route.distanceKm).replace(' away', '')} straight-line (not road directions)`,
        }}
        routePath={road ? road.path : null}
        height={height}
        privacyNote={privacyNote}
        ariaLabel="Map showing the pickup, the drop-off, and the route between them"
      />

      <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-muted" role="status" aria-live="polite">
        <Icon icon={faRoute} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald" />
        {road === null
          ? 'Finding the road route… showing a straight-line guide meanwhile.'
          : road
            ? `Road route estimate: ${road.distanceKm.toFixed(1)} km · ${formatDuration(road.durationMin)} by road. This is an estimate and does not include live traffic.`
            : `Road route is unavailable right now. Straight-line guide only (about ${formatDistance(route.distanceKm).replace(' away', '')}); use the directions buttons for road directions.`}
      </p>

      {showNavigation || showMyLocation ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {showMyLocation ? (
            <Button
              variant="outline"
              size="sm"
              className="min-h-11 px-4"
              loading={locating}
              disabled={locating}
              onClick={useMyLocation}
            >
              {!locating ? <Icon icon={faLocationCrosshairs} className="h-4 w-4" /> : null}
              {locating ? 'Finding your location…' : ownLocation ? 'Update my location' : 'Use my location'}
            </Button>
          ) : null}
          {showNavigation ? (
            <>
              <a
                href={directionsUrl(route.from)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-graphite px-4 text-[13px] font-semibold text-ivory transition hover:border-gold/50 hover:text-gold"
              >
                <Icon icon={faLocationDot} className="h-4 w-4 text-emerald" />
                Directions to pickup
              </a>
              <a
                href={directionsUrl(route.to)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-graphite px-4 text-[13px] font-semibold text-ivory transition hover:border-gold/50 hover:text-gold"
              >
                <Icon icon={faBuilding} className="h-4 w-4 text-emerald" />
                Directions to drop-off
              </a>
            </>
          ) : null}
        </div>
      ) : null}

      {locationError ? (
        <p className="mt-2.5 rounded-xl border border-amberbrand/40 bg-[#FBF3E2] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#96690F]" role="alert">
          {locationError}
        </p>
      ) : null}
      {ownLocation && !locationError ? (
        <p className="mt-2 text-xs text-muted" role="status">
          Your location is shown on the map. It is only used in your browser and is not saved.
        </p>
      ) : null}
    </div>
  );
}
