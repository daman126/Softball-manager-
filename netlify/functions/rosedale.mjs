// Pinch: reads one team's fixtures and results from That Rosedale Bounce
// (a community site built on North Harbour Softball draw data, shared with its owner's consent).
// Results are cached for an hour so the source site is only contacted occasionally.

const HOST = 'https://that-rosedale-bounce.netlify.app';
const MONTHS = {jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,sept:8,oct:9,nov:10,dec:11};

function json(obj, status = 200, cache = true) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=0, must-revalidate',
      'netlify-cdn-cache-control': cache ? 'public, s-maxage=3600, stale-while-revalidate=86400' : 'no-store'
    }
  });
}

function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'").replace(/&#x27;/g, "'").replace(/&nbsp;/g, ' ');
}

// Turn the page into a flat list of text lines. Links are kept as "@@href@@text|text".
export function toLines(html) {
  let b = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  b = b.replace(/<a\b[^>]*?href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, inner) => {
    const text = inner.replace(/<[^>]+>/g, '\u0001').replace(/\u0001+/g, '|').replace(/^\|+|\|+$/g, '').trim();
    return '\n@@' + href + '@@' + text + '\n';
  });
  b = b.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '\n');
  return decode(b).split(/\n/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function to24(h, m, ap) {
  let hh = parseInt(h, 10) % 12;
  if (/pm/i.test(ap)) hh += 12;
  return String(hh).padStart(2, '0') + ':' + m;
}

export function parseTeam(lines, html, team, season) {
  const sy = parseInt(season, 10);
  const out = { team: { id: team }, games: [], standing: null };

  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
             html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  if (og) {
    const m = decode(og[1]).match(/^(.+?) - (.+?) team for (.+?) \(/);
    if (m) { out.team.name = m[1]; out.team.division = m[2]; out.team.club = m[3]; }
  }

  const after = k => { const i = lines.findIndex(l => l === k); return i >= 0 ? lines[i + 1] : undefined; };
  const st = { place: after('Standing'), wins: after('Wins'), played: after('Played'), points: after('Points') };
  if (st.place) out.standing = st;

  let i = lines.findIndex(l => /^Fixtures$/i.test(l));
  if (i < 0) i = 0;

  let pre = { ha: '', res: null, sc: [] };
  let last = null;
  let expectPark = false, expectField = false;
  const seen = new Set();

  for (i = i + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/Additional games may be added/i.test(l)) break;

    const startsNew = /^(H|A|Win|Loss|Draw|Next|Bye|BYE|×)$/.test(l);
    if (expectPark && !l.startsWith('@@')) {
      expectPark = false;
      if (last && !last.venue && !startsNew && !/^(D\d+|@)$/.test(l)) { last.venue = l; continue; }
    }
    if (expectField && !l.startsWith('@@')) {
      expectField = false;
      if (last && !last.field && !startsNew) { last.field = l; continue; }
    }
    if (l.startsWith('@@')) { expectPark = false; expectField = false; }

    let m;
    if (l.startsWith('@@')) {
      const mm = l.match(/^@@([^@]*)@@(.*)$/);
      if (!mm) continue;
      const href = mm[1], text = mm[2];

      const mt = href.match(/\/seasons\/(\d+)\/matches\/(\d+)/);
      if (mt) {
        if (seen.has(mt[2])) {                 // the page repeats itself in a second layout: stop
          if (last && !last.mid) out.games.pop();
          break;
        }
        seen.add(mt[2]);
        const d = text.match(/(\d{1,2})(?:st|nd|rd|th)?\W*([A-Za-z]{3})/);
        if (last && !last.mid) {
          last.mid = mt[2];
          if (d) {
            const mo = MONTHS[d[2].toLowerCase()];
            if (mo !== undefined) {
              const yr = mo >= 6 ? sy : sy + 1;
              last.date = yr + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d[1]).padStart(2, '0');
            }
          }
        }
        continue;
      }

      const tm = href.match(/\/seasons\/\d+\/teams\/(\d+)(\/vs.*)?$/);
      if (tm && !tm[2] && tm[1] !== team) {
        const parts = text.split('|').filter(Boolean);
        last = {
          mid: null, bye: false, ha: pre.ha || '',
          result: pre.res && pre.res !== 'next' ? pre.res : null,
          score: pre.sc && pre.sc.length === 2 ? pre.sc : null,
          opp: parts[0] || '', oppClub: parts[1] || '', oppId: tm[1],
          date: null, time: '', venue: '', diamond: '', field: ''
        };
        out.games.push(last);
        pre = { ha: '', res: null, sc: [] };
      }
      continue;
    }

    if (/^(H|A)$/.test(l)) { pre = { ha: l, res: null, sc: [] }; continue; }
    if (/^(Win|Loss|Draw|Next)$/i.test(l)) { pre.res = l.toLowerCase(); continue; }
    if (/^(Bye|BYE|×)$/.test(l)) {
      if (!(last && last.bye && !last.mid)) {
        last = { mid: null, bye: true, ha: '', result: null, score: null, opp: 'Bye', date: null, time: '', venue: '', diamond: '', field: '' };
        out.games.push(last);
      }
      continue;
    }
    if (pre.res && ['win', 'loss', 'draw'].includes(pre.res) && /^\d+$/.test(l) && pre.sc.length < 2) { pre.sc.push(parseInt(l, 10)); continue; }
    if (l === 'to') continue;

    if ((m = l.match(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s*(.*)$/))) {
      if (last && !last.mid) { if (m[2]) last.venue = m[2]; else expectPark = true; }
      continue;
    }
    if ((m = l.match(/^D(\d+)\s*@\s*(\d{1,2}):(\d{2})\s*([AP]M)$/i))) {
      if (last) { last.diamond = 'D' + m[1]; last.time = to24(m[2], m[3], m[4]); }
      continue;
    }
    if ((m = l.match(/^D(\d+)$/))) { if (last) last.diamond = 'D' + m[1]; continue; }
    if ((m = l.match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i))) { if (last && !last.time) last.time = to24(m[1], m[2], m[3]); continue; }
    if (l === 'On') { expectField = true; continue; }
    if ((m = l.match(/^On (.+)$/))) { if (last && !last.field) last.field = m[1]; continue; }
  }

  out.games = out.games.map(g => ({
    mid: g.mid, bye: g.bye, ha: g.ha, result: g.result, score: g.score,
    opp: g.opp, oppClub: g.oppClub || '', date: g.date, time: g.time,
    venue: [g.venue, g.field || g.diamond].filter(Boolean).join(' · ')
  })).filter(g => g.date);
  return out;
}

export default async (req) => {
  const url = new URL(req.url);
  const team = (url.searchParams.get('team') || '').replace(/\D/g, '').slice(0, 9);
  const season = (url.searchParams.get('season') || '2026').replace(/\D/g, '').slice(0, 4);
  const debug = url.searchParams.get('debug') === '1';
  if (!team) return json({ ok: false, error: 'Missing team number' }, 400, false);

  let html;
  try {
    const r = await fetch(HOST + '/seasons/' + season + '/teams/' + team, {
      headers: { 'user-agent': 'PinchApp/1.0 (team lineup app; hourly cached)', 'accept': 'text/html' }
    });
    if (!r.ok) return json({ ok: false, error: 'The team page returned ' + r.status }, 502, false);
    html = await r.text();
  } catch (e) {
    return json({ ok: false, error: 'Could not reach That Rosedale Bounce' }, 502, false);
  }

  const lines = toLines(html);
  if (debug) return json({ ok: true, lines: lines.slice(0, 500) }, 200, false);

  const out = parseTeam(lines, html, team, season);
  if (!out.games.length) {
    return json({ ok: false, error: 'No fixtures were found on that team page', hint: 'Add &debug=1 to this address to see what was read' }, 200, false);
  }
  return json({ ok: true, fetchedAt: Date.now(), ...out });
};

export const config = { path: '/api/rosedale' };
