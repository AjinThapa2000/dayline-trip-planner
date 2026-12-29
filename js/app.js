import { plan, listFor, fmt, addDays, dayCount, costOf, metres } from './engine.js';
import { photosFor, tipsFor, coupleFor } from './photos.js';
import { listPacks, loadPack, findCity, findAddress, buildPack, weather } from './cities.js';

const $ = (s, el = document) => el.querySelector(s), view = $('#view');
const KEY = 'dayline-trip', PACK = 'dayline-pack';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https:\/\//.test(u || '') ? esc(u) : '#');
const link = (u, t) => `<a href="${safeUrl(u)}" target="_blank" rel="noopener">${t}</a>`;
const store = { get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('This browser is not letting the app save your trip.'); } } };
let trip = null, pack = null, result = null, packs = [], tab = 'plan', day = 0, sky = {}, map = null, draft = null;

const money = (n, dp) => { try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: trip?.currency || pack?.currency || 'GBP', maximumFractionDigits: dp ?? (n % 1 ? 2 : 0), minimumFractionDigits: n % 1 && dp == null ? 2 : 0 }).format(n); } catch { return Number(n).toFixed(2); } };
const dateText = (d, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(new Date(d + 'T12:00:00Z'));
const span = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 3500); }
const WMO = (c) => (c === 0 ? 'Clear' : c <= 2 ? 'Partly cloudy' : c === 3 ? 'Cloudy' : c <= 48 ? 'Fog' : c <= 57 ? 'Drizzle' : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Showers' : c <= 86 ? 'Snow showers' : 'Thunderstorms');
const ll = (p) => `${p.lat},${p.lng}`;
const directions = (a, b, mode) => `https://www.google.com/maps/dir/?api=1&origin=${ll(a)}&destination=${ll(b)}&travelmode=${mode}`;

// The pack as adjusted by this trip: own fares for cities without curated prices.
function tripPack() {
  if (!pack.auto) return pack;
  return { ...pack, transit: { ...pack.transit, busFare: Number(trip.fare) || 0, dayCap: Number(trip.dayCap) || Infinity } };
}
function replan() { result = plan(trip, tripPack()); day = Math.min(day, result.days.length - 1); }
function save() { store.set(KEY, trip); if (pack?.auto) store.set(PACK, pack); replan(); }

async function usePack(t) {
  const known = packs.find((p) => p.id === t.packId);
  if (known) return loadPack(known.file);
  const kept = store.get(PACK);
  if (kept && kept.id === t.packId) return kept;
  if (t.city) return buildPack(t.city);
  throw new Error('The city in this trip is not available.');
}
function valid(t) {
  const pt = (p) => p && typeof p.name === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lng), d = (x) => /^\d{4}-\d\d-\d\d$/.test(x || ''), h = (x) => /^\d\d:\d\d$/.test(x || '');
  return t && typeof t.packId === 'string' && d(t.start) && d(t.end) && t.end >= t.start && dayCount(t.start, t.end) <= 21 && h(t.arriveTime) && h(t.departTime) && pt(t.hotel) && pt(t.arriveAt) && pt(t.departFrom) && (t.extra || []).every(pt);
}
// Trip files and links can come from anyone, so rebuild them from known fields and types only.
function clean(t) {
  const n = (v, lo, hi, d) => (v == null || v === '' || !Number.isFinite(Number(v)) ? d : Math.min(hi, Math.max(lo, Number(v)))), s = (v, m = 120) => String(v ?? '').slice(0, m);
  const pt = (p) => ({ name: s(p.name), lat: p.lat, lng: p.lng, ...(p.buffer != null ? { buffer: n(p.buffer, 0, 300, 25) } : {}) });
  const one = (v, list, d) => (list.includes(v) ? v : d), c = t.city, money3 = /^[A-Z]{3}$/.test(t.currency) ? t.currency : 'GBP';
  const prefs = {};
  for (const [k, v] of Object.entries(t.prefs || {}).slice(0, 200)) if (v && /^[\w-]{1,40}$/.test(k) && k !== '__proto__') {
    const o = {}; if (v.must === true) o.must = true; if (v.skip === true) o.skip = true;
    if (v.day != null) o.day = n(v.day, 0, 20, 0); if (v.dur != null) o.dur = n(v.dur, 10, 480, 60); if (v.cost != null) o.cost = n(v.cost, 0, 1e6, 0);
    prefs[k] = o;
  }
  return {
    packId: s(t.packId, 60), start: t.start, end: t.end, arriveTime: t.arriveTime, departTime: t.departTime, checkIn: /^\d\d:\d\d$/.test(t.checkIn) ? t.checkIn : '15:00',
    arriveAt: pt(t.arriveAt), departFrom: pt(t.departFrom), hotel: pt(t.hotel), people: Math.round(n(t.people, 1, 20, 2)), pace: one(t.pace, ['relaxed', 'normal', 'full'], 'normal'), budget: one(t.budget, ['save', 'mix', 'all'], 'save'),
    maxWalk: n(t.maxWalk, 5, 60, 25), foodPerDay: n(t.foodPerDay, 0, 1e6, 0), currency: money3, fare: n(t.fare, 0, 1e6, null), dayCap: n(t.dayCap, 0, 1e6, null), prefs,
    view: t.view === 'auto' ? 'auto' : 'list',
    ...(Array.isArray(t.listDays) ? { listDays: t.listDays.slice(0, 21).map((d) => ({ start: /^\d\d:\d\d$/.test(d?.start) ? d.start : '09:15', stops: (Array.isArray(d?.stops) ? d.stops : []).slice(0, 40).map((x) => (typeof x === 'string' ? s(x, 60) : { meal: s(x?.meal, 30) || 'Meal', dur: n(x?.dur, 10, 240, 50) })) })) } : {}),
    events: Object.fromEntries(Object.entries(t.events || {}).slice(0, 20).map(([k, v]) => [s(k, 40), v === true])),
    booked: (Array.isArray(t.booked) ? t.booked : []).slice(0, 40).map((b) => ({ label: s(b?.label), amount: n(b?.amount, 0, 1e7, 0) })),
    extra: (t.extra || []).slice(0, 60).map((p) => ({ ...pt(p), id: 'own-' + s(p.id, 40).replace(/^own-|[^\w-]/g, ''), area: 'Added by you', dur: n(p.dur, 10, 480, 60), cost: n(p.cost, 0, 1e6, 0), priority: 5, hours: ['09:00', '21:00', '23:00'], tip: '', check: 'Opening hours are assumed, so check them.', url: s(p.url, 500) })),
    ...(c && Number.isFinite(c.lat) && Number.isFinite(c.lng) ? { city: { name: s(c.name), region: s(c.region), country: s(c.country), cc: s(c.cc, 2), tz: s(c.tz, 60), lat: c.lat, lng: c.lng } } : {}),
  };
}
async function openTrip(t) {
  if (!valid(t)) throw new Error('That trip file is incomplete or damaged.');
  t = clean(t);
  const p = await usePack(t);
  pack = p; trip = t; draft = null; save();
  const now = new Date().toLocaleDateString('en-CA'), i = result.days.findIndex((d) => d.date === now);
  day = Math.max(0, i); tab = 'plan'; render(); loadSky();
}
async function loadSky() {
  sky = {};
  const id = trip.packId, from = new Date().toLocaleDateString('en-CA'), limit = addDays(from, 15);
  const a = trip.start < from ? from : trip.start, b = trip.end > limit ? limit : trip.end;
  if (a > b) return;
  try { const w = await weather(pack, a, b); if (trip.packId === id) { sky = w; if (tab === 'plan') $('#sky') && ($('#sky').innerHTML = skyText()); } } catch { /* the plan works without a forecast */ }
}
const skyText = () => { const w = sky[result.days[day].date]; return w ? `${WMO(w.code)}, ${Math.round(w.lo)} to ${Math.round(w.hi)}°C, ${w.rain ?? 0}% chance of rain${w.gust > 35 ? `, gusts ${Math.round(w.gust)} mph` : ''}` : ''; };

// ---------- Plan ----------
function legHtml(x) {
  const dir = link(directions(x.from, x.to, x.mode === 'walk' ? 'walking' : x.mode === 'taxi' ? 'driving' : 'transit'), x.mode === 'walk' ? 'Walking route' : 'Live times and route');
  const each = x.fare ? ` · ${money(x.fare)} each` : '';
  let t;
  if (x.mode === 'walk') t = `Walk ${x.min} min to ${esc(x.to.name)} <span class="soft">(${(x.metres / 1000).toFixed(1)} km)</span>`;
  else if (x.mode === 'tram') t = `<strong class="t">Tram from ${esc(x.board.name)}</strong> towards ${esc(x.towards)}. Get off at <strong>${esc(x.alight.name)}</strong>.<br><span class="soft">${x.walkTo} min walk to the stop, ${x.ride} min ride, ${x.walkFrom} min walk${each}</span>`;
  else if (x.mode === 'taxi') t = `<strong class="b">Taxi to ${esc(x.to.name)}</strong>, about ${x.min} min. <span class="soft">Late at night, so fares are not included. Check for night buses.</span>`;
  else if (x.mode === 'transit') t = `<strong class="b">Public transport to ${esc(x.to.name)}</strong>, about ${x.min} min${each}.<br><span class="soft">Nearest station: ${esc(x.nearFrom.name)}. Nearest at the other end: ${esc(x.nearTo.name)}. Open the route for the best line or bus.</span>`;
  else t = `<strong class="b">Bus to ${esc(x.to.name)}</strong>, about ${x.min} min${each}. <span class="soft">${x.routes ? `Buses ${esc(x.routes)} serve this stop. ` : ''}The route link shows the stop and ${x.routes ? 'live times' : 'bus number'}.${x.note ? ' ' + esc(x.note) : ''}</span>`;
  return `${t}<div class="links">${dir}</div>`;
}
const badge = (p, c) => (p.pay === 'food' ? '<span class="tag food">Food and drinks</span>' : c > 0 ? `<span class="tag paid">${money(c)} each</span>` : c == null ? '<span class="tag paid">Paid, check price</span>' : `<span class="tag free">Free${p.priceNote ? ' ' + esc(p.priceNote) : ''}</span>`);
const lightAt = (x) => { const u = result.days[day].sun; return x.start < u.rise - 20 || x.start > u.set + 15 ? 'After dark' : x.start > u.set - 90 ? 'Low sun' : 'Daylight'; };
function editList() { trip.listDays ??= structuredClone(listFor(trip, pack).days); return trip.listDays; }
function moveStop(id, how) {
  const stops = editList()[day].stops, i = stops.indexOf(id); if (i < 0) return;
  if (how === 'Remove') stops.splice(i, 1);
  else { const j = i + (how === 'Earlier' ? -1 : 1); if (j < 0 || j >= stops.length) return toast(`It is already ${j < 0 ? 'first' : 'last'} on this day.`); [stops[i], stops[j]] = [stops[j], stops[i]]; }
  save(); const y = scrollY; renderPlan(); scrollTo(0, y); toast(how === 'Remove' ? 'Removed. Add it back on the Places tab.' : 'Moved.');
}
function shootHtml(x) {
  const p = x.place || x.event, c = x.place && (p.couple || pack.auto) ? coupleFor(p) : null, t = tipsFor(p, x.start, result.days[day].sun), li = (a) => `<ul>${a.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`;
  return `<div class="shots" data-shots="${esc(p.id)}" aria-label="Example photos of ${esc(p.name)}"></div>
    ${c ? `<h3>Couple photo ideas</h3>${li(c.poses)}${c.refs.length ? `<h4>See real couple shoots</h4><ul class="refs">${c.refs.map(([n, u]) => `<li>${link(u, esc(n))}</li>`).join('')}</ul>` : ''}${c.general ? '<p class="soft small">General ideas for this type of place.</p>' : ''}` : ''}
    <h3>Light</h3><p>${esc(t.light)}</p><h3>Photo tips</h3>${li(t.photo)}<h3>Video tips</h3>${li(t.video)}${t.general ? '<p class="soft small">General tips for this type of place.</p>' : ''}
    <button class="btn" data-toplan="${esc(p.id)}">Back to the plan</button>`;
}
const dayButtons = () => `<div class="days" role="group" aria-label="Choose a day">${result.days.map((x, i) => `<button data-day="${i}" aria-pressed="${i === day}"><b>${dateText(x.date, { weekday: 'short' })}</b>${dateText(x.date, { day: 'numeric', month: 'short' })}</button>`).join('')}</div>`;
const shootable = (x) => x.type === 'stop' || x.type === 'event';
// Photo ideas have their own section, so the plan stays short. Each place opens on its own.
function renderPhotos() {
  const list = result.days[day].items.filter(shootable);
  view.innerHTML = `<div class="narrow"><h1>Photo ideas</h1><p class="soft" style="margin-bottom:16px">Choose a day, then tap a place to see example photos, poses and tips.</p>${dayButtons()}
  ${list.map((x) => { const p = x.place || x.event; return `<details class="spot" id="photo-${esc(p.id)}"><summary><span class="num">${fmt(x.start)}</span><span><b>${esc(x.title)}</b><br><span class="soft small">${lightAt(x)}${p.couple ? ' · Couple poses' : ''}</span></span></summary><div class="shoot">${shootHtml(x)}</div></details>`; }).join('') || '<p>No photo stops on this day.</p>'}</div>`;
  watchShots();
}
function jumpTo(el) { if (!el) return; el.scrollIntoView(); scrollBy(0, -$('.top').offsetHeight - 12); ($('summary', el) || $('button', el))?.focus({ preventScroll: true }); }
let watcher = null;
function watchShots() {
  watcher?.disconnect();
  watcher = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { watcher.unobserve(e.target); fillShots(e.target); } }), { rootMargin: '250px' });
  document.querySelectorAll('[data-shots]').forEach((b) => watcher.observe(b));
}
async function fillShots(box) {
  const id = box.dataset.shots, p = [...pack.places, ...(trip.extra || []), ...(pack.events || [])].find((x) => x.id === id);
  if (!p) return;
  box.innerHTML = '<p class="soft small">Finding example photos…</p>';
  try {
    const list = await photosFor(p, trip.packId);
    box.innerHTML = list.length ? list.map((f) => `<figure><a href="${safeUrl(f.page)}" target="_blank" rel="noopener"><img src="${safeUrl(f.src)}" alt="${esc(f.title)}" loading="lazy"></a><figcaption>${esc(f.by)}, ${esc(f.licence)}${f.at ? `<br>${link('https://www.google.com/maps/search/?api=1&query=' + ll(f.at), 'Photo location')}` : ''}</figcaption></figure>`).join('')
      : `<p class="small soft">No free example photos found. ${link('https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(p.name + ' ' + pack.name), 'Search images')}</p>`;
  } catch (e) { box.innerHTML = `<p class="small soft">${esc(navigator.onLine ? e.message : 'Photos need an internet connection.')} <button class="linkbtn" data-reshoot>Try again</button></p>`; }
}
function itemHtml(x) {
  if (x.type === 'leg') return legHtml(x);
  const food = x.type === 'meal' ? `<div class="links">${link(`https://www.google.com/maps/search/restaurants/@${ll(x.at)},16z`, 'Restaurants near here')}</div>` : '';
  let more = '';
  if (x.type === 'stop') {
    const p = x.place, mine = result.list;
    more = `<p class="soft small">${badge(p, x.cost)} ${span(x.end - x.start)} · ${lightAt(x)}${p.area ? ' · ' + esc(p.area) : ''}</p>${x.warn ? `<p class="alert">${esc(x.warn)} Move it to another time or day.</p>` : ''}<p class="small">${x.suggested ? '<b>My suggestion.</b> ' : ''}${esc(p.tip)}</p>${p.check && (!p.checkOn || p.checkOn === result.days[day].date) ? `<p class="small soft">${esc(p.check)}</p>` : ''}
      <div class="links">${link(p.url, 'Details')}${mine ? ['Earlier', 'Later', 'Remove'].map((a) => `<button class="linkbtn" data-move="${a}" data-id="${esc(p.id)}" aria-label="${a}: ${esc(p.name)}">${a}</button>`).join('') : `<button class="linkbtn" data-skip="${esc(p.id)}" aria-label="Swap ${esc(p.name)} for something else">Swap this</button>`}</div>`;
  }
  if (x.type === 'event') more = `<p class="soft small">${badge({}, x.cost)} Until ${fmt(x.end)} · ${esc(x.event.area)}</p><p class="small">${esc(x.event.tip)}</p><div class="links">${link(x.event.url, 'Event information')}</div>`;
  if (x.type === 'meal' || x.type === 'free') more = `<p class="soft small">${span(x.end - x.start)}</p>`;
  return `<h3>${esc(x.title)}</h3>${more}${food}${shootable(x) ? `<button class="btn photo" data-photos="${esc((x.place || x.event).id)}" aria-label="Photo ideas for ${esc(x.title)}">Photo ideas</button>` : ''}`;
}
function listNote() {
  const s = result.days.flatMap((x) => x.items).filter((x) => x.type === 'stop'), food = s.filter((x) => x.place.pay === 'food').length, paid = s.filter((x) => x.cost > 0 || x.cost == null).length;
  return `<p class="soft small" style="margin-bottom:12px">${s.length} places: ${s.length - paid - food} free, ${paid} paid${food ? `, ${food} for food and drinks` : ''}.</p>`;
}
function renderPlan() {
  const d = result.days[day], c = result.costs, today = new Date();
  const isToday = d.date === today.toLocaleDateString('en-CA'), now = today.getHours() * 60 + today.getMinutes();
  view.innerHTML = `<div class="head"><div><h1>${esc(pack.name)}, ${dateText(trip.start, { day: 'numeric', month: 'short' })} to ${dateText(trip.end, { day: 'numeric', month: 'short' })}</h1><p class="soft">${esc(trip.hotel.name)} · ${trip.people} ${trip.people === 1 ? 'person' : 'people'}</p></div>
    <p class="sum"><b class="num">${money(c.total, 0)}</b><br><span class="soft small">whole trip, ${money(c.each, 0)} each</span></p></div>
  ${listFor(trip, pack) ? `<div class="modes" role="group" aria-label="Choose an itinerary"><button data-view="list" aria-pressed="${result.list}">Your places list</button><button data-view="auto" aria-pressed="${!result.list}">Automatic plan</button></div>` : ''}
  ${result.list ? listNote() : ''}
  ${dayButtons()}
  <div class="split"><div class="mapbox"><div id="map" role="region" aria-label="Map of the day"></div></div>
  <section><h2>${dateText(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
    <div class="facts"><span id="sky">${skyText()}</span><span>Light from ${fmt(d.sun.rise)} to ${fmt(d.sun.set)}</span><span>${d.walkKm.toFixed(1)} km on foot</span><span>Fares ${money(d.faresEach)} each${d.capUsed ? ' (daily cap reached)' : ''}</span></div>
    ${d.outside ? '<p class="alert">The saved opening hours and fares do not cover this date, so check each place before you go.</p>' : ''}
    ${d.over > 0 ? `<p class="alert">This day runs about ${span(d.over)} too long. Shorten or remove a stop.</p>` : ''}
    ${d.alerts.map((a) => `<p class="alert">${esc(a.text)} ${link(a.url, 'Source')}</p>`).join('')}
    <ol class="line">${d.items.map((x) => `<li ${shootable(x) ? `id="stop-${esc((x.place || x.event).id)}"` : ''} class="${x.type} ${x.mode || ''} ${isToday && x.end <= now ? 'past' : ''} ${isToday && x.start <= now && x.end > now ? 'now' : ''}"><span class="time">${fmt(x.start)}</span><span class="rail">${x.type === 'leg' ? '' : '<i class="dot"></i>'}</span><div class="body">${itemHtml(x)}</div></li>`).join('')}</ol>
    <p class="small soft">Walking and riding times are estimates. ${pack.checked ? `Opening hours and fares were last checked on ${dateText(pack.checked, { day: 'numeric', month: 'long', year: 'numeric' })}.` : ''}</p></section></div>`;
  drawMap(d);
}
function drawMap(d) {
  if (map) { map.remove(); map = null; }
  if (!window.L) { $('.mapbox').hidden = true; return; }
  map = L.map('map', { scrollWheelZoom: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
  const css = getComputedStyle(document.documentElement), col = (n) => css.getPropertyValue(n).trim(), pts = [ll(trip.hotel).split(',').map(Number)];
  const pin = (p, t, cls, text) => L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'pin ' + cls, html: t, iconSize: [26, 26] }), title: p.name, alt: p.name }).addTo(map).bindPopup(esc(text));
  pin(trip.hotel, 'H', 'home', trip.hotel.name);
  let n = 0;
  for (const x of d.items) {
    if (x.type === 'leg') {
      const path = x.mode === 'tram' ? [x.from, ...x.via, x.to] : [x.from, x.to];
      path.forEach((p) => pts.push([p.lat, p.lng]));
      L.polyline(path.map((p) => [p.lat, p.lng]), { color: x.mode === 'walk' ? '#50605c' : x.mode === 'tram' ? '#a3243b' : '#1c5d99', weight: x.mode === 'walk' ? 3 : 5, dashArray: x.mode === 'walk' ? '2 7' : null, opacity: .8 }).addTo(map);
      if (x.mode === 'tram') [x.board, x.alight].forEach((s) => L.circleMarker([s.lat, s.lng], { radius: 6, color: '#a3243b', fillColor: '#fff', fillOpacity: 1 }).addTo(map).bindPopup(esc('Tram stop: ' + s.name)));
    } else if (x.type === 'stop' || x.type === 'event') pin(x.at, ++n, '', `${fmt(x.start)} ${x.title}`);
  }
  map.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
}

// ---------- Places ----------
function renderPlaces() {
  const when = {}; result.days.forEach((d) => d.items.forEach((x) => { if (x.type === 'stop') when[x.place.id] = `${dateText(d.date, { weekday: 'short' })} ${fmt(x.start)}`; }));
  const all = [...pack.places, ...(trip.extra || [])].sort((a, b) => !!when[b.id] - !!when[a.id] || b.priority - a.priority);
  view.innerHTML = `<div class="narrow"><h1>Places in ${esc(pack.name)}</h1><p class="soft">${result.list ? 'You are editing your places list. Choose a day to add a place, or leave it out.' : 'Choose what matters and the plan rebuilds itself.'}</p>
  <ul class="places">${all.map((p) => { const o = (trip.prefs || {})[p.id] || {}, c = costOf(p, trip);
    return `<li data-place="${esc(p.id)}" class="${o.skip ? 'off' : ''}"><div><h2>${esc(p.name)}</h2><p class="soft small">${badge(p, c)} ${when[p.id] ? 'Planned ' + when[p.id] : o.skip ? 'Left out' : 'Not in the plan'}${p.area ? ' · ' + esc(p.area) : ''}</p><p class="small">${esc(p.tip)}</p></div>
    <div class="ctl">${result.list ? `<label>Day<select data-k="listday"><option value="">Not in list</option>${result.days.map((d, i) => `<option value="${i}" ${listFor(trip, pack).days[i].stops.includes(p.id) ? 'selected' : ''}>${dateText(d.date, { weekday: 'short', day: 'numeric' })}</option>`).join('')}</select></label>` : `<label>Include<select data-k="want"><option value="">Automatic</option><option value="must" ${o.must ? 'selected' : ''}>Must see</option><option value="skip" ${o.skip ? 'selected' : ''}>Leave out</option></select></label>
    <label>Day<select data-k="day"><option value="">Any day</option>${result.days.map((d, i) => `<option value="${i}" ${o.day === i ? 'selected' : ''}>${dateText(d.date, { weekday: 'short', day: 'numeric' })}</option>`).join('')}</select></label>`}
    <label>Minutes<input data-k="dur" type="number" min="10" max="480" step="5" value="${esc(o.dur || (result.list && listFor(trip, pack).dur[p.id]) || p.dur)}"></label>
    <label>Price each<input data-k="cost" type="number" min="0" step="0.01" placeholder="Not known" value="${esc(c)}"></label></div></li>`; }).join('')}</ul>
  <h2>Add your own place</h2><p class="soft small">A restaurant, shop or sight that is not listed.</p><form class="find" data-find="place"><input name="q" required aria-label="Place name or address" placeholder="Name or address"><button class="btn">Search</button></form><div class="hits" id="hits-place"></div></div>`;
}

// ---------- Costs ----------
function paidRows() {
  const s = result.days.flatMap((d) => d.items).filter((x) => (x.type === 'stop' && x.place.pay !== 'food' && (x.cost > 0 || x.cost == null)) || (x.type === 'event' && x.cost > 0));
  return s.length ? `<h2>Paid places and events</h2><table><thead><tr><th>Place</th><th>Each</th><th>Total for ${trip.people}</th></tr></thead><tbody>${s.map((x) => `<tr><td>${esc(x.title)}</td><td class="num">${x.cost == null ? 'Check' : money(x.cost)}</td><td>${x.cost == null ? '' : money(x.cost * trip.people)}</td></tr>`).join('')}</tbody></table><p class="soft small" style="margin:-12px 0 24px">Everything else on this plan is free to visit.</p>` : '';
}
function renderCosts() {
  const c = result.costs, rows = [['Travel, hotel and other bookings', c.booked], ['Tickets and entry', c.tickets], ['Public transport', c.transport], ['Food and drink', c.food]];
  view.innerHTML = `<div class="narrow"><h1>Trip cost: ${money(c.total, 0)}</h1><p class="soft">${money(c.each, 0)} each for ${trip.people}</p>
  <table><tbody>${rows.map((r) => `<tr><th scope="row">${r[0]}</th><td>${money(r[1])}</td></tr>`).join('')}</tbody><tfoot><tr><th scope="row">Total</th><td>${money(c.total)}</td></tr></tfoot></table>
  ${result.unpriced.length ? `<p class="alert">Not included yet: ${result.unpriced.map(esc).join(', ')}. Add prices on the Places tab.</p>` : ''}
  ${paidRows()}<h2>Bookings</h2><p class="soft small">Enter totals for everyone, such as train and hotel.</p><div id="booked">${(trip.booked || []).map((b, i) => `<div class="book"><input data-b="${i}" data-k="label" aria-label="Booking name" value="${esc(b.label)}"><input data-b="${i}" data-k="amount" aria-label="Amount for ${esc(b.label)}" type="number" min="0" step="0.01" value="${esc(b.amount)}"><button class="btn" data-unbook="${i}" aria-label="Remove ${esc(b.label)}" style="padding:0">×</button></div>`).join('')}</div><button class="btn" id="addbook">Add booking</button>
  <h2 style="margin-top:28px">Per person, by day</h2><table><thead><tr><th>Day</th><th>Tickets</th><th>Fares</th></tr></thead><tbody>${result.days.map((d) => `<tr><td>${dateText(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td class="num">${money(d.ticketsEach)}</td><td>${money(d.faresEach)}</td></tr>`).join('')}</tbody></table>
  ${pack.transit.note ? `<p class="small">${esc(pack.transit.note)} ${link(pack.transit.source, 'Fares source')}</p>` : pack.auto && (!trip.fare || !trip.foodPerDay) ? '<p class="alert">Public transport fares or the food budget are not set. Add them on the Trip tab for a full total.</p>' : ''}</div>`;
}

// ---------- Trip setup ----------
function blank(p) { return { packId: p.id, city: p.city, start: '', end: '', arriveTime: '14:00', departTime: '12:00', arriveAt: p.hubs[0], departFrom: p.hubs[0], hotel: null, checkIn: '15:00', people: 2, pace: 'normal', budget: 'save', maxWalk: 25, foodPerDay: ['GBP', 'EUR', 'USD', 'CHF'].includes(p.currency) ? 40 : 0, currency: p.currency, events: {}, prefs: {}, booked: [{ label: 'Travel', amount: 0 }, { label: 'Hotel', amount: 0 }], extra: [] }; }
function renderCity(first) {
  view.innerHTML = `<div class="narrow"><h1>${first ? 'Plan your days, stop by stop' : 'Plan a different city'}</h1><p class="soft">Enter a city, your dates and your hotel. You get a day-by-day plan with stops, transport and costs.</p>
  <div style="display:grid;gap:14px;margin-top:20px"><form class="find" data-find="city"><input name="q" required autocomplete="off" aria-label="City" placeholder="City, for example Rome"><button class="btn main">Find city</button></form><div class="hits" id="hits-city"></div>
  <p class="soft small">Ready with checked hours and fares:</p><div class="row">${packs.map((p) => `<button class="btn" data-pack="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>
  <p class="soft small">Already have a trip? <label class="linkbtn">Open a trip file<input type="file" id="import" accept=".json,application/json" style="position:absolute;opacity:0;width:1px"></label></p>
  ${trip ? '<button class="btn" data-back style="justify-self:start">Back to my trip</button>' : ''}</div></div>`;
}
function renderSetup() {
  const t = draft.trip, p = draft.pack, opt = (v, cur, l) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`;
  const hubs = [...p.hubs]; for (const h of [t.arriveAt, t.departFrom]) if (h && !hubs.some((x) => x.name === h.name)) hubs.push(h);
  draft.hubs = hubs;
  const f = (l, name, type, v, x = '') => `<label class="f">${l}<input name="${name}" type="${type}" value="${esc(v)}" ${x}></label>`;
  const hub = (l, name, cur) => `<label class="f">${l}<select name="${name}">${hubs.map((h) => opt(h.name, cur?.name, h.name)).join('')}</select></label>`;
  view.innerHTML = `<div class="narrow"><h1>${esc(p.name)} trip</h1><p class="soft">${p.auto ? 'Sights come from open map data. Hours and prices are not checked, so confirm them before you go.' : `Main hours and fares were checked on ${dateText(p.checked, { day: 'numeric', month: 'long', year: 'numeric' })}. Anything unconfirmed is marked in the plan.`} <button class="linkbtn" data-newcity>Change city</button></p>
  <form class="setup" id="setup"><fieldset><legend>Hotel</legend><div class="wide" style="display:grid;gap:8px"><div class="find"><input id="hotelq" autocomplete="off" aria-label="Hotel name or address" placeholder="Hotel name or address" value="${esc(t.hotel?.name || '')}"><button type="button" class="btn" id="hotelfind">Find hotel</button></div><div class="hits" id="hits-hotel">${t.hotel ? `<p class="small soft">Using ${esc(t.hotel.name)}</p>` : ''}</div></div></fieldset>
  <fieldset><legend>Dates and travel</legend>${f('First day', 'start', 'date', t.start, 'required')}${f('Last day', 'end', 'date', t.end, 'required')}${f('Arrival time', 'arriveTime', 'time', t.arriveTime, 'required')}${hub('Arrive at', 'arriveAt', t.arriveAt)}${f('Departure time', 'departTime', 'time', t.departTime, 'required')}${hub('Leave from', 'departFrom', t.departFrom)}</fieldset>
  <fieldset><legend>Your style</legend>${f('People', 'people', 'number', t.people, 'min="1" max="20" required')}
  <label class="f">Pace<select name="pace">${opt('relaxed', t.pace, 'Relaxed')}${opt('normal', t.pace, 'Balanced')}${opt('full', t.pace, 'Pack it in')}</select></label>
  <label class="f">Paid sights<select name="budget">${opt('save', t.budget, 'One highlight, rest free')}${opt('mix', t.budget, 'A few')}${opt('all', t.budget, 'As many as fit')}</select></label>
  <label class="f">Longest walk between stops<select name="maxWalk">${[15, 25, 40].map((m) => opt(m, t.maxWalk, m + ' minutes')).join('')}</select></label>
  ${f('Food per person per day', 'foodPerDay', 'number', t.foodPerDay, 'min="0" step="1"')}${f('Hotel check-in', 'checkIn', 'time', t.checkIn || '15:00')}</fieldset>
  ${p.auto ? `<fieldset><legend>Local money</legend>${f('Currency code', 'currency', 'text', t.currency, 'maxlength="3" pattern="[A-Za-z]{3}" required')}${f('Single bus or metro fare', 'fare', 'number', t.fare ?? '', 'min="0" step="0.01"')}${f('Day ticket or daily cap', 'dayCap', 'number', t.dayCap ?? '', 'min="0" step="0.01"')}</fieldset>` : ''}
  ${(p.events || []).length ? `<fieldset><legend>Events you are going to</legend>${p.events.map((e) => `<label class="check wide"><input type="checkbox" name="ev-${esc(e.id)}" ${t.events?.[e.id] ? 'checked' : ''}> ${esc(e.name)}, ${dateText(e.date, { day: 'numeric', month: 'short', year: 'numeric' })}</label>`).join('')}</fieldset>` : ''}
  <p class="err" id="err" role="alert"></p><div class="row"><button class="btn main">Build my plan</button>${trip ? '<button type="button" class="btn" data-back>Cancel</button>' : ''}</div></form>
  ${trip && draft.trip.packId === trip.packId ? `<section style="margin-top:32px;border-top:1px solid var(--line);padding-top:16px;display:grid;gap:12px"><h2>Save or move this trip</h2><p class="soft small">Your trip is kept only in this browser. The link and file contain your hotel and dates, so share them only with people you trust.</p><div class="row"><button class="btn" id="copy">Copy trip link</button><button class="btn" id="export">Save trip file</button><label class="btn">Open trip file<input type="file" id="import" accept=".json,application/json" style="position:absolute;opacity:0;width:1px"></label><button class="btn" id="print">Print this day</button></div></section>` : ''}</div>`;
}
function readForm() {
  const form = $('#setup'), v = Object.fromEntries(new FormData(form)), t = draft.trip, num = (x) => (x === '' || x == null ? null : Number(x));
  Object.assign(t, { start: v.start, end: v.end, arriveTime: v.arriveTime, departTime: v.departTime, checkIn: v.checkIn || '15:00', people: num(v.people), pace: v.pace, budget: v.budget, maxWalk: num(v.maxWalk), foodPerDay: num(v.foodPerDay) || 0, arriveAt: draft.hubs.find((h) => h.name === v.arriveAt), departFrom: draft.hubs.find((h) => h.name === v.departFrom) });
  if (draft.pack.auto) Object.assign(t, { currency: (v.currency || '').toUpperCase(), fare: num(v.fare), dayCap: num(v.dayCap) });
  t.events = Object.fromEntries((draft.pack.events || []).map((e) => [e.id, !!v['ev-' + e.id]]));
}
const pack64 = (o) => { const b = new TextEncoder().encode(JSON.stringify(o)); let s = ''; b.forEach((x) => { s += String.fromCharCode(x); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unpack64 = (s) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));

function render() {
  if (map) { map.remove(); map = null; }
  $('#tabs').hidden = !trip;
  document.querySelectorAll('#tabs button').forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  if (!trip && !draft) return renderCity(true);
  if (tab === 'trip' || !trip) { if (!draft) draft = { trip: structuredClone(trip), pack }; return renderSetup(); }
  ({ plan: renderPlan, photos: renderPhotos, places: renderPlaces, costs: renderCosts })[tab]();
}
const startDraft = (p) => { draft = { pack: p, trip: blank(p) }; tab = 'trip'; render(); scrollTo(0, 0); };
let found = {};
async function search(kind, q, box, btn) {
  btn.disabled = true; box.innerHTML = '<p class="soft">Searching…</p>';
  try {
    const r = kind === 'city' ? await findCity(q) : await findAddress(q, kind === 'hotel' ? draft.pack : pack);
    found[kind] = r;
    box.innerHTML = r.length ? r.map((x, i) => `<button type="button" data-hit="${kind}:${i}"><b>${esc(x.name)}</b><br><span class="soft small">${esc(x.region || x.detail)}</span></button>`).join('') : `<p>Nothing found for “${esc(q)}”. ${kind === 'city' ? 'Check the spelling.' : 'Try the street address or postcode.'}</p>`;
  } catch (e) { box.innerHTML = `<p class="err">Search did not work: ${esc(e.message)}</p>`; }
  btn.disabled = false;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.tab) { tab = d.tab; draft = null; render(); scrollTo(0, 0); }
  else if (d.day) { day = Number(d.day); render(); }
  else if (d.photos) { tab = 'photos'; render(); const el = document.getElementById('photo-' + d.photos); if (el) el.open = true; jumpTo(el); }
  else if (d.toplan) { tab = 'plan'; render(); jumpTo(document.getElementById('stop-' + d.toplan)); }
  else if (d.view) { trip.view = d.view; save(); renderPlan(); }
  else if (d.move) moveStop(d.id, d.move);
  else if (d.skip) { (trip.prefs ??= {})[d.skip] = { skip: true }; save(); renderPlan(); toast('Swapped. You can bring it back on the Places tab.'); }
  else if (d.pack) { b.disabled = true; try { startDraft(await loadPack(packs.find((p) => p.id === d.pack).file)); } catch (x) { b.disabled = false; toast('Could not load that city: ' + x.message); } }
  else if (d.reshoot != null) fillShots(b.closest('[data-shots]'));
  else if (d.newcity != null) renderCity(false);
  else if (d.back != null) { draft = null; tab = 'plan'; render(); }
  else if (d.hit) {
    const [kind, i] = d.hit.split(':'), x = found[kind][i];
    if (kind === 'city') {
      const box = $('#hits-city'); box.innerHTML = `<p class="soft">Finding the best-known sights in ${esc(x.name)}. This can take up to a minute.</p>`;
      const ready = packs.find((p) => p.name === x.name && metres(p, x) < 20000);
      try { startDraft(ready ? await loadPack(ready.file) : await buildPack(x)); } catch (err) { box.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
    } else if (kind === 'hotel') { readForm(); draft.trip.hotel = { name: x.name, lat: x.lat, lng: x.lng }; renderSetup(); }
    else { (trip.extra ??= []).push({ id: 'own-' + Date.now(), name: x.name, area: 'Added by you', lat: x.lat, lng: x.lng, dur: 60, cost: 0, priority: 5, hours: ['09:00', '21:00', '23:00'], tip: '', check: 'Opening hours are assumed, so check them.', url: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(x.detail) }); save(); renderPlaces(); toast(x.name + ' added.'); }
  }
  else if (b.id === 'hotelfind') { const q = $('#hotelq').value.trim(); if (q) search('hotel', q, $('#hits-hotel'), b); }
  else if (b.id === 'addbook') { (trip.booked ??= []).push({ label: 'New booking', amount: 0 }); save(); renderCosts(); }
  else if (d.unbook) { trip.booked.splice(Number(d.unbook), 1); save(); renderCosts(); }
  else if (b.id === 'copy') { const u = location.origin + location.pathname + '#trip=' + pack64(trip); try { await navigator.clipboard.writeText(u); toast('Link copied. Open it on your phone.'); } catch { prompt('Copy this link:', u); } }
  else if (b.id === 'export') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(trip, null, 1)], { type: 'application/json' })); a.download = 'my-trip.json'; a.click(); URL.revokeObjectURL(a.href); }
  else if (b.id === 'print') { tab = 'plan'; draft = null; render(); setTimeout(() => print(), 100); }
});
document.addEventListener('submit', (e) => {
  e.preventDefault(); const f = e.target;
  if (f.dataset.find) return search(f.dataset.find, f.q.value.trim(), $('#hits-' + f.dataset.find), $('button', f));
  if (f.id === 'setup') {
    readForm(); const t = draft.trip, err = $('#err'), n = t.start && t.end ? dayCount(t.start, t.end) : 0;
    const msg = !t.hotel ? 'Find your hotel and choose it from the list.' : n < 1 ? 'The last day must be on or after the first day.' : n > 21 ? 'Trips can be up to 21 days long.' : n === 1 && t.departTime <= t.arriveTime ? 'On a one-day trip, leave after you arrive.' : '';
    if (msg) { err.textContent = msg; return; }
    for (const k of Object.values(t.prefs || {})) if (k.day >= n) delete k.day;
    pack = draft.pack; trip = t; draft = null; day = 0; tab = 'plan'; save(); render(); loadSky(); scrollTo(0, 0);
  }
});
document.addEventListener('change', async (e) => {
  const x = e.target, k = x.dataset.k;
  if (x.id === 'import') { const file = x.files[0]; if (!file) return; try { await openTrip(JSON.parse(await file.text())); } catch (err) { toast('Could not open that file: ' + err.message); } return; }
  const li = x.closest('[data-place]');
  if (li && k) {
    const o = ((trip.prefs ??= {})[li.dataset.place] ??= {}), v = x.value;
    if (k === 'listday') { const id = li.dataset.place, L = editList(); L.forEach((d) => { d.stops = d.stops.filter((s) => s !== id); }); if (v !== '') L[v].stops.push(id); }
    else if (k === 'want') { delete o.must; delete o.skip; if (v) o[v] = true; } else if (v === '') delete o[k]; else o[k] = Math.max(k === 'dur' ? 10 : 0, Number(v));
    save(); const y = scrollY; renderPlaces(); scrollTo(0, y); $(`[data-place="${CSS.escape(li.dataset.place)}"] [data-k="${k}"]`)?.focus({ preventScroll: true }); toast('Plan updated.');
  } else if (x.dataset.b != null) { trip.booked[x.dataset.b][k] = k === 'amount' ? Math.max(0, Number(x.value) || 0) : x.value; save(); renderCosts(); }
});

async function fromHash() {
  const m = location.hash.match(/^#trip=([\w-]+)$/); if (!m) return false;
  history.replaceState(null, '', location.pathname); // keep trip details out of the address bar and history
  const t = unpack64(m[1]), old = store.get(KEY);
  if (valid(old) && JSON.stringify(old) !== JSON.stringify(t) && !confirm('Open the trip from this link? It replaces the trip saved in this browser.')) return false;
  await openTrip(t); return true;
}
async function boot() {
  try { packs = await listPacks(); } catch { /* other cities still work */ }
  try { if (await fromHash()) return; } catch (e) { toast('That trip link did not work: ' + e.message); }
  const kept = store.get(KEY);
  try { if (valid(kept)) return await openTrip(kept); } catch (e) { toast('Could not reopen your trip: ' + e.message); }
  render();
}
addEventListener('hashchange', () => fromHash().catch((e) => toast('That trip link did not work: ' + e.message)));
window.addEventListener('load', boot);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
