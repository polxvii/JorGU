// A clip that stops part-way carries on from where it was (resume.ts; user 2026-12-16).
import { describe, expect, it } from 'vitest';
import { RESUME, afterEnded, afterError, atCutOff, endedEarly, resumeAt, stuckAgain } from '../../src/apps/youtube/resume';

describe('resume a clip that stopped part-way', () => {
  it('"ended" well before the end is not the end; near the end, or with no length known, it is', () => {
    expect(endedEarly(120, 600)).toBe(true);
    expect(endedEarly(597, 600)).toBe(false);
    expect(endedEarly(600, 600)).toBe(false);
    expect(endedEarly(600 - RESUME.earlyEndS, 600)).toBe(false);
    expect(endedEarly(0, 0)).toBe(false);
    expect(endedEarly(Number.NaN, 600)).toBe(false);
  });

  it('"ended": part-way is checked; the real end, a live stream\'s end, or out of tries moves on (review 2026-12-18)', () => {
    expect(afterEnded(120, 600, false, 0)).toBe('check');
    expect(afterEnded(598, 600, false, 0)).toBe('advance');
    // A live stream: its length is the time since it began and the viewer sits behind it, so "ended" is its end.
    expect(afterEnded(12_468_300, 12_468_320, true, 0)).toBe('advance');
    expect(afterEnded(120, 600, false, RESUME.maxTries)).toBe('advance');
  });

  it('YouTube\'s 1-minute cut-off point (car log 2026-12-24: exactly 60.0 s)', () => {
    expect(atCutOff(60)).toBe(true);
    expect(atCutOff(59.6)).toBe(true);
    expect(atCutOff(61.4)).toBe(true);
    expect(atCutOff(57)).toBe(false);
    expect(atCutOff(125)).toBe(false);
  });

  it('a dropped stream part-way tries the same clip again, up to the limit, then skips', () => {
    expect(afterError(5, true, 0)).toBe('resume');
    expect(afterError(5, true, RESUME.maxTries - 1)).toBe('resume');
    expect(afterError(5, true, RESUME.maxTries)).toBe('skip');
    // Never played: skipped as before (a clip that can't play here).
    expect(afterError(5, false, 0)).toBe('skip');
  });

  it('removed, private or not allowed outside YouTube: skipped at once; 153 stops', () => {
    for (const code of [100, 101, 150]) expect(afterError(code, true, 0)).toBe('skip');
    expect(afterError(153, true, 0)).toBe('stop');
  });

  it('carries on a little before where it stopped', () => {
    expect(resumeAt(125.7)).toBe(123);
    expect(resumeAt(1)).toBe(0);
  });

  it('stopping again near the last stop is YouTube\'s cut-off, not the connection (seen 2026-12-18: 40 s, 57 s, 59.6 s)', () => {
    expect(stuckAgain(-1, 40)).toBe(false);
    expect(stuckAgain(40, 57)).toBe(false);
    expect(stuckAgain(57, 59.6)).toBe(true);
    expect(stuckAgain(57, 57 + RESUME.stuckS)).toBe(false);
  });
});
