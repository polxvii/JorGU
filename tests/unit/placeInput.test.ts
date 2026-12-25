// "Where to?" paste (user 2026-12-25): text, coordinates, Plus Codes, Google / Apple Maps links, short links.
import { describe, expect, it, vi } from 'vitest';
import { destLabel, destQuery, destTarget, makeDest, parseDest } from '../../src/apps/map/destination';
import { extractUrl, isShortMapsLink, parseMapsUrl, parsePlainText, resolvePlaceInput } from '../../src/apps/map/placeInput';
import { decodeFull, encodePrefix, parsePlusCode, recoverNearest } from '../../src/apps/map/plusCode';

const BKK = { lat: 13.7563, lng: 100.5018 };
const near = (a: { lat: number; lng: number } | null, b: { lat: number; lng: number }, d = 0.0002) => {
  expect(a).not.toBeNull();
  expect(Math.abs(a!.lat - b.lat)).toBeLessThan(d);
  expect(Math.abs(a!.lng - b.lng)).toBeLessThan(d);
};

describe('Plus Codes (Open Location Code)', () => {
  it('decodes full codes to the centre of their area (published test values)', () => {
    near(decodeFull('8FVC2222+22'), { lat: 47.0000625, lng: 8.0000625 }, 1e-9);
    near(decodeFull('7FG49QCJ+2VX'), { lat: 20.3701125, lng: 2.782234375 }, 1e-9);
    near(decodeFull('7fg49qcj+2v'), { lat: 20.3700625, lng: 2.7821875 }, 1e-9);
  });

  it('tells full, short and non-codes apart', () => {
    expect(parsePlusCode('7P52QH5V+X2')).toEqual({ code: '7P52QH5V+X2', full: true });
    expect(parsePlusCode('qh5v+x2')).toEqual({ code: 'QH5V+X2', full: false });
    expect(parsePlusCode('5V+X2')).toEqual({ code: '5V+X2', full: false });
    for (const s of ['QH5V+', 'QH5+X2', 'QH5V+X', 'QH5A+X2', 'Sukhumvit 24', '1+1']) expect(parsePlusCode(s), s).toBeNull();
  });

  it('a short code is the nearest place with that code to the car, also across a cell edge', () => {
    for (const p of [BKK, { lat: 13.999, lng: 100.999 }, { lat: 18.7883, lng: 98.9853 }, { lat: -33.8568, lng: 151.2153 }]) {
      const full = encodePrefix(p.lat, p.lng, 10);
      const code = `${full.slice(0, 8)}+${full.slice(8)}`;
      near(decodeFull(code), p);
      for (const [dLat, dLng] of [[0, 0], [0.3, -0.3], [-0.4, 0.45]]) {
        near(recoverNearest(code.slice(4), { lat: p.lat + dLat, lng: p.lng + dLng }), p);
      }
      near(recoverNearest(code.slice(2), { lat: p.lat + 5, lng: p.lng - 5 }), p);
    }
  });
});

describe('destination strings', () => {
  it('"Label @lat,lng" keeps the exact spot; plain text stays text', () => {
    const d = makeDest('Central World', { lat: 13.746612345, lng: 100.539321987 });
    expect(d).toBe('Central World @13.746612,100.539322');
    expect(destLabel(d)).toBe('Central World');
    expect(destQuery(d)).toBe('13.746612,100.539322');
    expect(destTarget(d)).toEqual({ lat: 13.746612, lng: 100.539322 });
    expect(parseDest('Sukhumvit 24')).toEqual({ label: 'Sukhumvit 24', point: null });
    expect(destTarget('Cafe @Siam')).toBe('Cafe @Siam');
    expect(destTarget('13.7563, 100.5018')).toEqual(BKK);
    expect(destTarget('95, 200')).toBe('95, 200');
  });
});

describe('typed / pasted text', () => {
  it('text as typed; coordinates and Plus Codes become points', () => {
    expect(parsePlainText('  Siam  Paragon ', BKK)).toBe('Siam Paragon');
    expect(parsePlainText('13.7563, 100.5018', BKK)).toBe('13.7563, 100.5018');
    near(destTarget(parsePlainText('8FVC2222+22', BKK)) as { lat: number; lng: number }, { lat: 47.0000625, lng: 8.0000625 }, 1e-5);
    const short = parsePlainText(`${encodePrefix(13.7466, 100.5393, 10).slice(4, 8)}+${encodePrefix(13.7466, 100.5393, 10).slice(8)}`, BKK);
    near(destTarget(short) as { lat: number; lng: number }, { lat: 13.7466, lng: 100.5393 });
    expect(destLabel(short)).toMatch(/^[2-9CFGHJMPQRVWX]{4}\+[2-9CFGHJMPQRVWX]{2}$/);
    // A short code with a place after it: Google looks it up there (the car may be far away).
    expect(parsePlainText('8Q6R+2X Chiang Mai', BKK)).toBe('8Q6R+2X Chiang Mai');
    expect(parsePlainText('Central World @13.746612,100.539322', BKK)).toBe('Central World @13.746612,100.539322');
  });
});

describe('map links', () => {
  const dest = (href: string) => parseMapsUrl(new URL(href));

  it('a place link: its name, at its own pin when the link has one', () => {
    expect(dest('https://www.google.com/maps/place/Central+World/@13.7466,100.5393,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d13.746612!4d100.539321!16s'))
      .toBe('Central World @13.746612,100.539321');
    expect(dest('https://www.google.co.th/maps/place/%E0%B8%AA%E0%B8%A2%E0%B8%B2%E0%B8%A1/@13.7455,100.5340,17z')).toBe('สยาม @13.7455,100.534');
  });

  it('?q= links (what a short link turns into), search, directions, bare coordinates', () => {
    expect(dest("https://maps.google.com/?q=Seattle%E2%80%93Tacoma+Int'l+Airport+(SEA),+17801+International+Blvd,+SeaTac,+WA+98158,+United+States&ftid=0x5490435542eafefd:0x99d3d9c4c7dc37b7&entry=gps"))
      .toBe("Seattle–Tacoma Int'l Airport (SEA), 17801 International Blvd, SeaTac, WA 98158, United States");
    expect(dest('https://maps.google.com/?q=13.7563,100.5018')).toBe('13.7563,100.5018 @13.7563,100.5018');
    expect(dest('https://www.google.com/maps/search/Siam+Paragon/@13.74,100.53,15z')).toBe('Siam Paragon');
    expect(dest('https://www.google.com/maps/dir/Home/MBK+Center/@13.74,100.53,15z')).toBe('MBK Center');
    expect(dest('https://www.google.com/maps/dir/?api=1&destination=Icon+Siam')).toBe('Icon Siam');
    expect(dest('https://www.google.com/maps/@13.7563,100.5018,15z')).toBe('13.7563,100.5018 @13.7563,100.5018');
    expect(dest('https://maps.apple.com/?q=Terminal+21&ll=13.7377,100.5604')).toBe('Terminal 21 @13.7377,100.5604');
  });

  it('not a map link, or no place in it', () => {
    expect(dest('https://example.com/maps/place/X')).toBeNull();
    expect(dest('https://www.google.com/search?q=pizza')).toBeNull();
    expect(dest('https://www.google.com/maps')).toBeNull();
  });

  it('finds the link in copied text; knows short links', () => {
    expect(extractUrl('ร้านนี้นะ\nhttps://maps.app.goo.gl/AbCd123?g_st=ic ไปกัน')!.href).toBe('https://maps.app.goo.gl/AbCd123?g_st=ic');
    expect(isShortMapsLink(new URL('https://maps.app.goo.gl/AbCd123'))).toBe(true);
    expect(isShortMapsLink(new URL('https://goo.gl/maps/AbCd123'))).toBe(true);
    expect(isShortMapsLink(new URL('https://goo.gl/AbCd123'))).toBe(false);
  });

  it('resolves: short link through the Worker; failures say so, never a wrong place', async () => {
    const expand = vi.fn(async () => 'https://maps.google.com/?q=Terminal+21+Asok&ftid=0x1:0x2');
    expect(await resolvePlaceInput('ดูที่นี่ https://maps.app.goo.gl/AbCd123?g_st=ic', BKK, expand)).toEqual({ dest: 'Terminal 21 Asok' });
    expect(expand).toHaveBeenCalledWith('https://maps.app.goo.gl/AbCd123?g_st=ic');
    expect(await resolvePlaceInput('https://maps.app.goo.gl/AbCd123', BKK, async () => null)).toEqual({ error: 'link' });
    expect(await resolvePlaceInput('https://maps.app.goo.gl/AbCd123', BKK, async () => 'https://example.com/')).toEqual({ error: 'link' });
    expect(await resolvePlaceInput('https://www.facebook.com/somecafe', BKK, expand)).toEqual({ error: 'link' });
    expect(await resolvePlaceInput('Siam Paragon', BKK, expand)).toEqual({ dest: 'Siam Paragon' });
    expect(expand).toHaveBeenCalledTimes(1);
  });
});
