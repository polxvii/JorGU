import { type ReactNode, useState } from 'react';
import { useT } from '../../i18n';
import type { MessageKey } from '../../i18n';
import { Sheet } from '../../shell/Sheet';
import type { Rect } from '../../shell/geometry';
import { THEMES, THEME_IDS } from '../../theme/themes';
import { useSettings } from './settingsStore';
import { CONTINUE_WITH, HIDE_UP_TO, type HideUpTo, type ThemeId } from './types';
import { useSeen } from '../../apps/youtube/seenStore';
import { setSpeed, usePlayerUi } from '../../apps/youtube/player';
import { setAutoAdd } from '../../apps/youtube/playActions';
import { SPEED_PRESETS, formatSpeed } from '../../apps/youtube/speed';
import { AccountSection } from '../../apps/youtube/library/ConnectCard';
import { mapsConfigured } from '../../apps/map/config';
import { MONTHLY_CAPS, SKUS, allowedToday, daysLeftInMonth, usedThisMonth, usedToday, useMapUsage } from '../../apps/map/usage';

/** The YouTube player's last events (user 2026-12-18: clips stop at 59 s in the car): a screenshot shows what happened. */
function PlayerLog() {
  const t = useT();
  const log = usePlayerUi((s) => s.log);
  if (log.length === 0) return null;
  return (
    <details className="mt-2 px-1 text-[12px] text-text-dim" data-testid="player-log">
      <summary className="min-h-10 cursor-pointer py-2 font-semibold">{t('settings.playerLog')}</summary>
      <pre className="tabular whitespace-pre-wrap break-all font-sans leading-5">{log.join('\n')}</pre>
    </details>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4">
      <h3 className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-wide text-text-dim">{title}</h3>
      {children}
    </section>
  );
}

function Segmented<V extends string>({ value, options, onChange, testId }: {
  /** null: none lit (e.g. the mini player was dragged to its own size). */
  value: V | null;
  options: { value: V; label: string }[];
  onChange: (v: V) => void;
  testId: string;
}) {
  return (
    <div className="flex gap-2" role="radiogroup" data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          data-value={o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-12 flex-1 rounded-xl px-3 text-[16px] font-semibold ${
            value === o.value ? 'bg-accent text-on-accent' : 'bg-bg text-text'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SettingsSheet({ rect }: { rect: Rect }) {
  const t = useT();
  const s = useSettings();
  const [confirmReset, setConfirmReset] = useState(false);
  // Re-render when the counters change.
  useMapUsage((u) => `${u.month}${JSON.stringify(u.used)}${u.day}${JSON.stringify(u.today)}`);

  return (
    <Sheet rect={rect} title={t('settings.title')} testId="settings-sheet">
      <Section title={t('settings.language')}>
        <Segmented
          testId="setting-language"
          value={s.language}
          onChange={s.setLanguage}
          options={[
            { value: 'en', label: t('settings.languageEn') },
            { value: 'th', label: t('settings.languageTh') },
          ]}
        />
      </Section>

      <Section title={t('settings.driverSide')}>
        <Segmented
          testId="setting-driver-side"
          value={s.layout.driverSide}
          onChange={s.setDriverSide}
          options={[
            { value: 'right', label: t('settings.driverRight') },
            { value: 'left', label: t('settings.driverLeft') },
          ]}
        />
      </Section>

      <Section title={t('settings.splitDirection')}>
        <Segmented
          testId="setting-direction"
          value={s.layout.direction}
          onChange={s.setDirection}
          options={[
            { value: 'auto', label: t('settings.directionAuto') },
            { value: 'side', label: t('settings.directionSide') },
            { value: 'stacked', label: t('settings.directionStacked') },
          ]}
        />
        <p className="mt-2 px-1 text-[13px] text-text-dim">{t('settings.directionHint')}</p>
      </Section>

      <Section title={t('settings.theme')}>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" data-testid="setting-theme">
          {THEME_IDS.map((id: ThemeId) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={s.themeId === id}
              data-value={id}
              onClick={() => s.setTheme(id)}
              className={`flex min-h-14 items-center gap-2 rounded-xl px-3 text-left text-[14px] font-semibold ${
                s.themeId === id ? 'ring-2 ring-accent' : ''
              }`}
              style={{ background: THEMES[id].bg, color: THEMES[id].text }}
            >
              <span className="h-5 w-5 shrink-0 rounded-full" style={{ background: THEMES[id].accent }} />
              <span className="min-w-0 truncate">{t(`theme.${id}` as MessageKey)}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title={t('settings.nightMode')}>
        <Segmented
          testId="setting-night"
          value={s.nightMode.auto ? 'auto' : 'off'}
          onChange={(v) => s.setNightMode({ auto: v === 'auto' })}
          options={[
            { value: 'auto', label: t('settings.nightAuto') },
            { value: 'off', label: t('settings.nightOff') },
          ]}
        />
        {s.nightMode.auto && (
          <div className="mt-2 flex gap-2">
            <label className="flex flex-1 flex-col gap-1 text-[13px] text-text-dim">
              {t('settings.nightStart')}
              <input
                type="time"
                value={s.nightMode.start}
                onChange={(e) => s.setNightMode({ start: e.target.value })}
                className="min-h-12 rounded-xl bg-bg px-3 text-[16px] text-text"
              />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-[13px] text-text-dim">
              {t('settings.nightEnd')}
              <input
                type="time"
                value={s.nightMode.end}
                onChange={(e) => s.setNightMode({ end: e.target.value })}
                className="min-h-12 rounded-xl bg-bg px-3 text-[16px] text-text"
              />
            </label>
          </div>
        )}
      </Section>

      <Section title={t('settings.account')}>
        <AccountSection />
      </Section>

      <Section title={`${t('settings.youtube')} · ${t('settings.playbackSpeed')}`}>
        <Segmented
          testId="setting-speed"
          value={String(s.youtube.playbackRate)}
          onChange={(v) => setSpeed(Number(v))}
          options={SPEED_PRESETS.map((r) => ({ value: String(r), label: formatSpeed(r) }))}
        />
      </Section>

      <Section title={t('settings.autoContinue')}>
        <Segmented
          testId="setting-auto-continue"
          value={s.youtube.continueWith}
          onChange={(v) => setAutoAdd(v as (typeof CONTINUE_WITH)[number])}
          options={CONTINUE_WITH.map((v) => ({ value: v, label: t(`settings.continue.${v}`) }))}
        />
        <p className="mt-1 px-1 text-[13px] text-text-dim">{t(`settings.continueHint.${s.youtube.continueWith}`)}</p>
      </Section>

      <Section title={t('settings.hidePlayed')}>
        <Segmented
          testId="setting-hide-played"
          value={s.youtube.hidePlayed ? 'on' : 'off'}
          onChange={(v) => s.setHidePlayed(v === 'on')}
          options={[
            { value: 'on', label: t('settings.on') },
            { value: 'off', label: t('settings.off') },
          ]}
        />
        <p className="mt-1 px-1 text-[13px] text-text-dim">{t('settings.hidePlayedHint')}</p>
        <button
          type="button"
          data-testid="setting-forget-clips"
          onClick={() => useSeen.getState().forgetClips()}
          className="mt-2 min-h-12 w-full rounded-xl bg-bg text-[15px] font-semibold text-text"
        >
          {t('settings.forgetClips')}
        </button>
      </Section>

      <Section title={t('settings.hideUpTo')}>
        <Segmented
          testId="setting-hide-up-to"
          value={String(s.youtube.hideUpTo)}
          onChange={(v) => s.setHideUpTo(Number(v) as HideUpTo)}
          options={HIDE_UP_TO.map((sec) => ({ value: String(sec), label: t('settings.minutes', { count: sec / 60 }) }))}
        />
        <p className="mt-1 px-1 text-[13px] text-text-dim">{t('settings.hideUpToHint')}</p>
      </Section>

      <Section title={t('settings.miniPlayer')}>
        <Segmented
          testId="setting-mini-size"
          value={s.youtube.miniWidth ? null : s.youtube.miniPlayerSize}
          onChange={s.setMiniPlayerSize}
          options={[
            { value: '356x200', label: '356 × 200' },
            { value: '480x270', label: '480 × 270' },
          ]}
        />
        <p className="mt-1 px-1 text-[13px] text-text-dim">{t('settings.miniSizeHint')}</p>
        <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup" data-testid="setting-mini-corner">
          {(['auto', 'tl', 'tr', 'bl', 'br'] as const).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={!s.youtube.miniAt && s.youtube.miniCorner === c}
              data-value={c}
              onClick={() => s.setMiniCorner(c)}
              className={`min-h-12 rounded-xl px-3 text-[15px] font-semibold ${c === 'auto' ? 'col-span-2' : ''} ${
                !s.youtube.miniAt && s.youtube.miniCorner === c ? 'bg-accent text-on-accent' : 'bg-bg text-text'
              }`}
            >
              {t(`settings.corner.${c}`)}
            </button>
          ))}
        </div>
        <p className="mt-1 px-1 text-[13px] text-text-dim">{t('settings.cornerHint')}</p>
      </Section>

      <Section title={t('settings.map')}>
        {mapsConfigured() ? (
          <>
            <Segmented
              testId="setting-map-mode"
              value={s.map.mode}
              onChange={s.setMapMode}
              options={[
                { value: 'js', label: t('settings.mapJs') },
                { value: 'embed', label: t('settings.mapEmbed') },
              ]}
            />
            <div className="mt-3">
              <Segmented
                testId="setting-route-line"
                value={s.map.routeLine ? 'on' : 'off'}
                onChange={(v) => s.setRouteLine(v === 'on')}
                options={[
                  { value: 'off', label: t('settings.routeLineOff') },
                  { value: 'on', label: t('settings.routeLineOn') },
                ]}
              />
              <p className="mt-1 px-1 text-[13px] text-text-dim">{t('settings.routeLineHint')}</p>
            </div>
            <div className="mt-3">
              <Segmented
                testId="setting-route-info"
                value={s.map.routeInfoAt}
                onChange={s.setRouteInfoAt}
                options={[
                  { value: 'top', label: t('settings.routeInfoTop') },
                  { value: 'bottom', label: t('settings.routeInfoBottom') },
                ]}
              />
            </div>
            <div className="mt-3">
              <Segmented
                testId="setting-map-colors"
                value={s.map.colors}
                onChange={s.setMapColors}
                options={[
                  { value: 'day', label: t('settings.mapColorsDay') },
                  { value: 'auto', label: t('settings.mapColorsAuto') },
                  { value: 'night', label: t('settings.mapColorsNight') },
                ]}
              />
              <p className="mt-1 px-1 text-[13px] text-text-dim">{t('settings.mapColorsHint')}</p>
            </div>
            <div className="mt-2 flex flex-col gap-1 rounded-xl bg-bg p-3 text-[14px]" data-testid="setting-map-usage">
              {SKUS.map((sku) => (
                <p key={sku} data-testid={`setting-map-usage-${sku}`}>
                  {t(sku === 'map' ? 'settings.mapQuotaMaps' : sku === 'route' ? 'settings.mapQuotaRoutes' : 'settings.mapQuotaTraffic', {
                    leftMonth: (MONTHLY_CAPS[sku] - usedThisMonth(sku)).toLocaleString('en-US'),
                    usedMonth: usedThisMonth(sku).toLocaleString('en-US'),
                    capMonth: MONTHLY_CAPS[sku].toLocaleString('en-US'),
                    usedDay: usedToday(sku),
                    capDay: allowedToday(sku),
                  })}
                </p>
              ))}
              <p className="text-[13px] text-text-dim">{t('settings.mapQuotaNote', { days: daysLeftInMonth() })}</p>
            </div>
          </>
        ) : (
          <p className="px-1 text-[14px] text-text-dim">{t('settings.mapNotSetUp')}</p>
        )}
      </Section>

      <Section title={t('settings.dockSize')}>
        <Segmented
          testId="setting-dock-size"
          value={s.dockSize}
          onChange={s.setDockSize}
          options={[
            { value: 'normal', label: t('settings.dockNormal') },
            { value: 'large', label: t('settings.dockLarge') },
            { value: 'xlarge', label: t('settings.dockXLarge') },
          ]}
        />
      </Section>

      <Section title={t('settings.reset')}>
        <button
          type="button"
          data-testid="setting-reset"
          onClick={() => {
            if (confirmReset) {
              s.reset();
              setConfirmReset(false);
            } else {
              setConfirmReset(true);
            }
          }}
          className={`min-h-12 w-full rounded-xl px-3 text-[16px] font-semibold ${
            confirmReset ? 'bg-danger text-bg' : 'bg-bg text-danger'
          }`}
        >
          {confirmReset ? t('settings.resetConfirm') : t('settings.reset')}
        </button>
        <p className="mt-4 px-1 text-[12px] text-text-dim">{t('settings.version', { version: __APP_VERSION__ })}</p>
        <PlayerLog />
      </Section>
    </Sheet>
  );
}
