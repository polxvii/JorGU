// /api/maps/expand (spec §7.3, user 2026-12-25): a short Google Maps link → where it points. Google mocked.
import { describe, expect, it, vi } from 'vitest';
import { handleApi } from '../../worker/index';
import type { Env } from '../../worker/lib/env';
import { HttpError } from '../../worker/lib/http';
import { expandMapsLink, isMapsUrl, isShortMapsLink } from '../../worker/lib/mapsLink';

const LONG = "https://maps.google.com/?q=Seattle%E2%80%93Tacoma+Int'l+Airport+(SEA)&ftid=0x5490435542eafefd:0x99d3d9c4c7dc37b7&entry=gps";
const redirect = (to: string, status = 302) => new Response('<html>body never read</html>', { status, headers: { Location: to } });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof HttpError ? `${e.status} ${e.code}` : String(e);
  }
}

describe('expandMapsLink', () => {
  it('reads the redirect only: one GET, manual redirects, nothing forwarded; returns the Maps link', async () => {
    const f = vi.fn(async () => redirect(LONG));
    expect(await expandMapsLink('https://maps.app.goo.gl/7B5SjtoxUMavkpnz7?g_st=ic', f)).toBe(new URL(LONG).href);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://maps.app.goo.gl/7B5SjtoxUMavkpnz7?g_st=ic');
    expect(init).toMatchObject({ method: 'GET', redirect: 'manual' });
    expect(Object.keys(init.headers as Record<string, string>).sort()).toEqual(['Accept', 'User-Agent']);
  });

  it('follows short-link hops and a consent page’s "continue", never fetching google.com itself', async () => {
    const f = vi.fn(async (u: unknown) =>
      String(u).includes('goo.gl/maps/') ? redirect('https://maps.app.goo.gl/next') : redirect(`https://consent.google.com/ml?continue=${encodeURIComponent(LONG)}`),
    );
    expect(await expandMapsLink('https://goo.gl/maps/abc', f)).toBe(new URL(LONG).href);
    expect(f.mock.calls.map((c) => c[0])).toEqual(['https://goo.gl/maps/abc', 'https://maps.app.goo.gl/next']);
  });

  it('refuses anything but Google short links, and redirects anywhere else', async () => {
    const f = vi.fn(async () => redirect(LONG));
    for (const bad of ['https://example.com/x', 'http://maps.app.goo.gl/x', 'https://maps.app.goo.gl:8443/x', 'https://u:p@maps.app.goo.gl/x', 'https://goo.gl/other', 'not a url']) {
      expect(await code(expandMapsLink(bad, f)), bad).toMatch(/^400 /);
    }
    expect(f).not.toHaveBeenCalled();
    expect(await code(expandMapsLink('https://maps.app.goo.gl/x', async () => redirect('http://127.0.0.1/admin')))).toBe('502 NOT_A_MAP');
    expect(await code(expandMapsLink('https://maps.app.goo.gl/x', async () => new Response('page', { status: 200 })))).toBe('502 NO_REDIRECT');
    expect(await code(expandMapsLink('https://maps.app.goo.gl/x', async () => redirect('https://maps.app.goo.gl/x')))).toBe('502 REDIRECTS');
    expect(await code(expandMapsLink('https://maps.app.goo.gl/x', async () => { throw new Error('offline'); }))).toBe('502 UNREACHABLE');
  });

  it('host checks', () => {
    expect(isMapsUrl(new URL('https://www.google.co.th/maps/place/X'))).toBe(true);
    expect(isMapsUrl(new URL('https://maps.google.com/?q=X'))).toBe(true);
    expect(isMapsUrl(new URL('https://www.google.com/search?q=X'))).toBe(false);
    expect(isMapsUrl(new URL('https://google.com.evil.example/maps'))).toBe(false);
    expect(isShortMapsLink(new URL('https://maps.app.goo.gl/x'))).toBe(true);
  });
});

describe('GET /api/maps/expand', () => {
  const env = {} as Env;
  it('needs no account; cross-site and bad input refused before any fetch', async () => {
    const res = await handleApi(new Request('https://app.example/api/maps/expand?url=https%3A%2F%2Fexample.com%2F'), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: 'NOT_A_SHORT_LINK' });
    const cross = await handleApi(new Request('https://app.example/api/maps/expand?url=https%3A%2F%2Fmaps.app.goo.gl%2Fx', { headers: { 'Sec-Fetch-Site': 'cross-site' } }), env);
    expect(cross.status).toBe(403);
    const post = await handleApi(new Request('https://app.example/api/maps/expand', { method: 'POST' }), env);
    expect(post.status).toBe(405);
  });
});
