// A clip that stops before its end (user 2026-12-16: "sometimes the next clip starts before this one has ended").
// In the car the connection drops now and then: the player then reports an error (code 5) or "ended" part-way
// through, and JorGu used to move on to the next clip. Now the same clip carries on from where it was. Pure rules,
// unit-tested; player.ts does the playing.

export const RESUME = {
  /** "Ended" with more than this left (seconds) is not the real end. */
  earlyEndS: 5,
  /** ...and only if the player is still ended after this long (an ad can end with "ended" and the clip go on). */
  confirmMs: 1500,
  /** Tries per clip before it's skipped as before. */
  maxTries: 3,
  /** Wait before trying again after an error. */
  delayMs: 2000,
  /** Start this much before where it stopped, so nothing is missed. */
  backS: 2,
  /**
   * Stopped again less than this far (seconds) past the last stop: not a dropped connection. Since Dec 2026 YouTube's
   * own player stops at about 1 minute in browsers it doesn't trust (seen in test browsers with a plain embed too,
   * 2026-12-18); trying again only creeps up to that point.
   */
  stuckS: 10,
} as const;

/** The clip stopped again near where it stopped last time (`lastStop` < 0: first stop of this clip). */
export const stuckAgain = (lastStop: number, here: number) => lastStop >= 0 && here - lastStop < RESUME.stuckS;

/** The player said "ended": was that the clip's real end? Unknown length (0) counts as the end. */
export function endedEarly(time: number, duration: number): boolean {
  return duration > 0 && Number.isFinite(time) && duration - time > RESUME.earlyEndS;
}

/**
 * What to do after a player error. 153 (no Referer: our bug) stops; 100 / 101 / 150 (removed, private, not allowed
 * outside YouTube) skip at once; anything else part-way through a clip that was playing (dropped stream: 5) tries
 * the same clip again, up to RESUME.maxTries; a clip that never played is skipped.
 */
export function afterError(code: number, played: boolean, tries: number): 'stop' | 'skip' | 'resume' {
  if (code === 153) return 'stop';
  if (code === 100 || code === 101 || code === 150) return 'skip';
  return played && tries < RESUME.maxTries ? 'resume' : 'skip';
}

/** Where to carry on: a little before where it stopped. */
export const resumeAt = (lastTime: number) => Math.max(0, Math.floor(lastTime - RESUME.backS));
