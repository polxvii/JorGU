// Device position for the map (spec §7.1): one watchPosition for the whole app, started when the Map app first
// shows. In the CarPlay host app geolocation depends on its permission (§3.10): without it the map still works
// by search, and the position/speed readouts stay hidden.
import { create } from 'zustand';

export interface Position {
  lat: number;
  lng: number;
  /** m/s, null when the device doesn't report it. */
  speed: number | null;
  heading: number | null;
  accuracy: number;
  at: number;
}

interface GeoState {
  pos: Position | null;
  error: 'denied' | 'unavailable' | null;
  /** No new fix for GEO_STALE_MS: the car's dot turns grey and the speed hides. */
  stale: boolean;
  watching: boolean;
  start: () => void;
  /** Ask once more (from a tap, so a browser that allows it can show its permission prompt again). */
  retry: () => void;
}

const OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 };

/**
 * The browser can stop sending positions without an error (user 2026-12-01: the map stayed where the trip started
 * until JorGu was restarted; iOS can drop a page's watch while it's in the background, and a denied watch is gone for
 * good). No fix for this long while JorGu shows: the watch is started again. Back on screen after a while: at once.
 */
export const GEO_RESTART_MS = 15_000;
export const GEO_WAKE_MS = 5_000;
export const GEO_STALE_MS = 30_000;
const CHECK_MS = 5_000;

let watchId: number | null = null;
/** Date.now() of the last fix, and of the last time the watch was started. */
let lastFix = 0;
let lastStart = 0;

const shown = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

function watch(): void {
  const g = navigator.geolocation;
  if (watchId !== null) g.clearWatch(watchId);
  lastStart = Date.now();
  watchId = g.watchPosition(onPos, onErr, OPTIONS);
}

/** Every few seconds: an old position is marked, a quiet watch is started again (not after a denial: that's a tap). */
function check(): void {
  const now = Date.now();
  const s = useGeo.getState();
  const stale = !!s.pos && now - lastFix > GEO_STALE_MS;
  if (stale !== s.stale) useGeo.setState({ stale });
  if (shown() && s.error !== 'denied' && now - Math.max(lastFix, lastStart) > GEO_RESTART_MS) watch();
}

function wake(): void {
  if (!shown()) return;
  if (useGeo.getState().error !== 'denied' && Date.now() - Math.max(lastFix, lastStart) > GEO_WAKE_MS) watch();
  check();
}

export const useGeo = create<GeoState>()((set, get) => ({
  pos: null,
  error: null,
  stale: false,
  watching: false,
  start: () => {
    if (get().watching) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      set({ error: 'unavailable' });
      return;
    }
    set({ watching: true });
    watch();
    setInterval(check, CHECK_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake);
    if (typeof window !== 'undefined') window.addEventListener('pageshow', wake);
  },
  retry: () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    if (!get().watching) return get().start();
    // A watch that ended (denied, then allowed) never comes back by itself: a new one, not just one fix.
    watch();
  },
}));

function onPos(p: GeolocationPosition): void {
  lastFix = Date.now();
  useGeo.setState({
    error: null,
    stale: false,
    pos: {
      lat: p.coords.latitude,
      lng: p.coords.longitude,
      speed: p.coords.speed,
      heading: p.coords.heading,
      accuracy: p.coords.accuracy,
      at: p.timestamp,
    },
  });
}

function onErr(e: GeolocationPositionError): void {
  // A timeout while a fix already exists isn't worth a message.
  if (e.code === e.TIMEOUT && useGeo.getState().pos) return;
  useGeo.setState({ error: e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable' });
}

export const kmh = (mps: number | null): number | null => (mps === null || mps < 0 ? null : Math.round(mps * 3.6));
