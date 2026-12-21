import { CONTINUE_WITH } from '../../features/settings/types';
import { useSettings } from '../../features/settings/settingsStore';
import { useUi } from '../../features/settings/uiStore';
import { useT } from '../../i18n';
import { Icon } from '../../shell/Icon';
import { Sheet } from '../../shell/Sheet';
import type { Rect } from '../../shell/geometry';
import { type Repeat, useQueue } from './queueStore';
import { playIndex } from './player';
import { setAutoAdd } from './playActions';
import { SpeedButton } from './SpeedButton';
import { MuteButton, SeekButton } from './TransportButtons';

export function QueueSheet({ rect }: { rect: Rect }) {
  const t = useT();
  const items = useQueue((s) => s.items);
  const index = useQueue((s) => s.index);
  const repeat = useQueue((s) => s.repeat);
  const shuffle = useQueue((s) => s.shuffle);
  const { setRepeat, toggleShuffle, remove, clear } = useQueue.getState();
  const order = useQueue((s) => s.order);
  const continueWith = useSettings((s) => s.youtube.continueWith);
  const hidePlayed = useSettings((s) => s.youtube.queueHidePlayed);
  const setHidePlayed = useSettings((s) => s.setQueueHidePlayed);
  // Played = before the current clip in play order (shuffle included). Hidden from the list only, still in the queue.
  const played = new Set(order.slice(0, Math.max(0, order.indexOf(index))));
  const anyPlayed = played.size > 0;
  // Clear sits in the header, always in reach (user 2026-12-18); one tap empties the queue, so it can be undone.
  const clearAll = () => {
    const { items: before, index: at, order } = useQueue.getState();
    clear();
    useUi.getState().showToast({ message: 'toast.queueCleared', action: { label: 'toast.undo', run: () => useQueue.setState({ items: before, index: at, order }) } });
  };
  const repeats: { value: Repeat; label: string }[] = [
    { value: 'off', label: t('queue.repeatOff') },
    { value: 'all', label: t('queue.repeatAll') },
    { value: 'one', label: t('queue.repeatOne') },
  ];
  return (
    <Sheet
      rect={rect}
      title={t('queue.title')}
      testId="queue-sheet"
      actions={
        items.length > 0 && (
          <>
            {/* Next to Clear (user 2026-12-21): hide the clips already played from the list. */}
            <button
              type="button"
              aria-pressed={hidePlayed}
              data-testid="queue-hide-played"
              onClick={() => setHidePlayed(!hidePlayed)}
              className={`flex h-12 shrink-0 items-center gap-1 rounded-xl px-3 text-[15px] font-semibold ${hidePlayed ? 'bg-accent text-on-accent' : 'bg-bg text-text'}`}
            >
              <Icon name="hide" size={20} />
              {t('queue.hidePlayed')}
            </button>
            <button
              type="button"
              data-testid="queue-clear"
              onClick={clearAll}
              className="flex h-12 shrink-0 items-center gap-1 rounded-xl bg-bg px-3 text-[15px] font-semibold text-danger"
            >
              <Icon name="trash" size={20} />
              {t('queue.clear')}
            </button>
          </>
        )
      }
    >
      <div className="flex items-center justify-center gap-2 py-1" data-testid="queue-controls">
        <SeekButton seconds={-10} testId="queue-back10" />
        <SeekButton seconds={10} testId="queue-forward10" />
        <MuteButton testId="queue-mute" />
        <SpeedButton testId="queue-speed" />
      </div>
      <div className="flex items-center gap-2 py-1">
        <Icon name="repeat" size={22} className="shrink-0 text-text-dim" />
        <div className="flex flex-1 gap-1" role="radiogroup" aria-label={t('queue.repeat')} data-testid="queue-repeat">
          {repeats.map((r) => (
            <button
              key={r.value}
              type="button"
              role="radio"
              aria-checked={repeat === r.value}
              data-value={r.value}
              onClick={() => setRepeat(r.value)}
              className={`min-h-12 flex-1 rounded-xl text-[15px] font-semibold ${repeat === r.value ? 'bg-accent text-on-accent' : 'bg-bg text-text'}`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={shuffle}
          aria-label={t('queue.shuffle')}
          data-testid="queue-shuffle"
          onClick={toggleShuffle}
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${shuffle ? 'bg-accent text-on-accent' : 'bg-bg text-text'}`}
        >
          <Icon name="shuffle" size={22} />
        </button>
      </div>
      {/* Same switch as Settings (user 2026-12-18): a tap in a list queues the rest of it, or only that clip. */}
      <div className="flex flex-col gap-1 py-1">
        <span className="px-1 text-[13px] text-text-dim">{t('settings.autoContinue')}</span>
        <div className="flex gap-1" role="radiogroup" aria-label={t('settings.autoContinue')} data-testid="queue-auto-add">
          {CONTINUE_WITH.map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={continueWith === v}
              data-value={v}
              onClick={() => setAutoAdd(v)}
              className={`min-h-12 flex-1 rounded-xl text-[15px] font-semibold ${continueWith === v ? 'bg-accent text-on-accent' : 'bg-bg text-text'}`}
            >
              {t(`settings.continue.${v}`)}
            </button>
          ))}
        </div>
      </div>

      {hidePlayed && anyPlayed && (
        <p className="px-1 pt-2 text-center text-[13px] text-text-dim" data-testid="queue-played-hidden">
          {t('queue.playedHidden', { count: played.size })}
        </p>
      )}
      {items.length === 0 ? (
        <p className="px-1 py-6 text-center text-text-dim">{t('queue.empty')}</p>
      ) : (
        <ol className="mt-2 flex flex-col gap-1" data-testid="queue-list">
          {items.map((it, i) => hidePlayed && played.has(i) ? null : (
            <li key={it.key} className={`flex items-center gap-1 rounded-xl ${i === index ? 'bg-accent text-on-accent' : 'bg-bg text-text'}`}>
              <button
                type="button"
                onClick={() => playIndex(i, { auto: false })}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 text-left"
              >
                <span className="tabular w-6 shrink-0 text-right text-[14px] opacity-70">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold">{it.title ?? t('yt.untitled')}</span>
                  <span className="block truncate text-[13px] opacity-75">
                    {i === index ? t('queue.nowPlaying') : [it.channel ?? it.videoId, it.auto ? t('queue.fromList') : ''].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
              <button
                type="button"
                aria-label={t('queue.remove')}
                onClick={() => remove(i)}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
              >
                <Icon name="close" size={20} />
              </button>
            </li>
          ))}
        </ol>
      )}
    </Sheet>
  );
}
