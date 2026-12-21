// Settings shape (spec §13). Persisted in localStorage.
// Extension vs §13: web AppRefs carry a stable instance `id` so swapping two web panes never reloads them (M1 plan Q3).

export type AppKind = 'map' | 'youtube' | 'web';
export type WebInstanceId = 'w1' | 'w2';

export type AppRef =
  | { kind: 'map' }
  | { kind: 'youtube' }
  | { kind: 'web'; id: WebInstanceId; url: string };

/** What the App Picker can request. Web instances get their id assigned by the store. */
export type AppPick =
  | { kind: 'map' }
  | { kind: 'youtube' }
  | { kind: 'web'; url?: string };

export type PaneIndex = 0 | 1;
export type DriverSide = 'right' | 'left';
export type LayoutMode = 'single' | 'split';
export type ThemeId = 'carbon' | 'racing' | 'neon' | 'emerald' | 'amber' | 'stealth';
export type Language = 'en' | 'th';
export type MiniPlayerSize = '356x200' | '480x270';
/** Mini player corner: 'auto' = bottom corner on the driver side (user request 2026-11-11); t/b = top/bottom, l/r = left/right. */
export type MiniCorner = 'auto' | 'tl' | 'tr' | 'bl' | 'br';
/** Where the mini player was dragged (user 2026-11-27: anywhere, not only corners): 0–1 across the room it can move in. */
export type MiniAt = { x: number; y: number };
/**
 * A Web page floating in a small window when it isn't in a pane (user 2026-11-27, like YouTube's mini player). Only
 * when the user asks (the float button in the Web toolbar): JorGu can't tell whether a site is playing anything.
 */
export type WebMini = { floating: WebInstanceId | null; at: MiniAt | null; w: number; h: number };
/** The car's place on the map, moved with the arrows (user 2026-11-27): share of the map's width / height from its default. */
export type CarShift = { x: number; y: number };
/** Dock (right toolbar) size: button 64 / 80 / 96 px. */
export type DockSize = 'normal' | 'large' | 'xlarge';

export type WebViewMode =
  | { mode: 'auto'; zoom: number } // 0.5–2 (viewMode.ts ZOOM_STEPS; the Web menu offers ZOOMS)
  | { mode: 'mobile' }
  | { mode: 'desktop' };

export interface Bookmark {
  id: string;
  title: string;
  url: string;
  pinned: boolean;
  viewMode?: WebViewMode;
}

export interface SavedPlace {
  id: string;
  label: string;
  query: string;
  lat?: number;
  lng?: number;
  list?: string;
  source?: 'manual' | 'takeout';
}

/** How two panes share the screen: 'auto' = top/bottom on a portrait screen, side by side on a landscape one. */
export type SplitDirection = 'auto' | 'side' | 'stacked';

export interface LayoutSettings {
  mode: LayoutMode;
  direction: SplitDirection;
  /** Share of the usable width (height when stacked) given to pane 0, 0.30–0.70. */
  splitRatio: number;
  panes: [AppRef, AppRef];
  focusedPane: PaneIndex;
  fullscreenPane: PaneIndex | null;
  /** Pane 1 is always on the driver side; 'left' mirrors the whole layout. */
  driverSide: DriverSide;
}

export interface Settings {
  language: Language;
  themeId: ThemeId;
  nightMode: { auto: boolean; start: string; end: string };
  layout: LayoutSettings;
  map: {
    mode: 'js' | 'embed';
    /** Draw the route on the live map with the Routes API (capped at 320/day). Off: the free Embed directions view. */
    routeLine: boolean;
    follow: boolean;
    traffic: boolean;
    /** Route options (Routes API route modifiers; Embed `avoid`). Both stay in the Essentials route SKU. */
    avoidTolls: boolean;
    avoidHighways: boolean;
    /** Route box (time, distance, arrival): top or bottom corner of the map. Tap it to switch. */
    routeInfoAt: 'top' | 'bottom';
    /** Map colours (user 2026-11-13: the day map may read better). Fixed for each map load. */
    colors: 'day' | 'auto' | 'night';
    /** Car moved right (+x) / down (+y) of its usual place on the map, as a share of the map size (±0.4). */
    carShift: CarShift;
    savedPlaces: SavedPlace[];
    recentDestinations: string[];
  };
  web: {
    bookmarks: Bookmark[];
    recent: string[];
    viewModes: Record<string, WebViewMode>;
    /** Searches from the address box (user 2026-11-13). */
    search: 'google' | 'bing';
    desktopWidth: 1024 | 1280 | 1440;
    /** The floating window (user 2026-11-27). */
    mini: WebMini;
  };
  youtube: {
    miniPlayerSize: MiniPlayerSize;
    miniCorner: MiniCorner;
    /** Dragged to this spot; null = in `miniCorner`. Picking a corner clears it. */
    miniAt: MiniAt | null;
    /** Dragged to this width (16:9, ≥ 356; user 2026-11-27); null = `miniPlayerSize`. Picking a size clears it. */
    miniWidth: number | null;
    playbackRate: number;
    /**
     * After the last clip in the queue: 'list' = a tap in a list queues the rest of that list, 'off' = stop.
     * (A third choice, YouTube's Mix, was removed on 2026-11-16: only music has one.)
     */
    continueWith: ContinueWith;
    /** New and Trending leave out clips played in JorGu (last 30 days); Search marks them. */
    hidePlayed: boolean;
    /** Queue list leaves out the clips before the one playing (user 2026-12-21). */
    queueHidePlayed: boolean;
    /** New and Trending hide clips up to this many seconds (user 2026-11-13: Shorts run to 3 min now). */
    hideUpTo: HideUpTo;
  };
  dockSize: DockSize;
  library: { feedChannelLimit: number };
  playbackLoginCheck?: { testedAt: string; sawAds: boolean; browser: string };
}

export const HIDE_UP_TO = [60, 120, 180] as const;
export const CONTINUE_WITH = ['list', 'off'] as const;
export type ContinueWith = (typeof CONTINUE_WITH)[number];
export type HideUpTo = (typeof HIDE_UP_TO)[number];

export function defaultSettings(): Settings {
  return {
    language: 'en',
    themeId: 'carbon',
    nightMode: { auto: true, start: '18:30', end: '06:00' },
    layout: {
      mode: 'split',
      direction: 'auto',
      splitRatio: 0.5,
      panes: [{ kind: 'youtube' }, { kind: 'map' }],
      focusedPane: 1,
      fullscreenPane: null,
      driverSide: 'right',
    },
    map: { mode: 'js', routeLine: true, follow: true, traffic: true, avoidTolls: false, avoidHighways: false, routeInfoAt: 'bottom', colors: 'day', carShift: { x: 0, y: 0 }, savedPlaces: [], recentDestinations: [] },
    web: { bookmarks: [], recent: [], viewModes: {}, desktopWidth: 1280, search: 'google', mini: { floating: null, at: null, w: 480, h: 320 } },
    youtube: { miniPlayerSize: '356x200', miniCorner: 'auto', miniAt: null, miniWidth: null, playbackRate: 1, continueWith: 'list', hidePlayed: true, queueHidePlayed: false, hideUpTo: 120 },
    dockSize: 'normal',
    library: { feedChannelLimit: 50 },
  };
}

export type SurfaceId = 'map' | 'youtube' | `web:${WebInstanceId}`;

export function surfaceIdOf(app: AppRef): SurfaceId {
  return app.kind === 'web' ? `web:${app.id}` : app.kind;
}
