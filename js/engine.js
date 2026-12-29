// Planning engine: no DOM and no network, so it runs in the browser and in tests.
// Times are minutes after local midnight. Values over 1440 run into the next day.

const R = 6371000;
const DETOUR = 1.3; // streets are longer than straight lines
const WALK_M_PER_MIN = 75;

export const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
export const fmt = (m) => {
  const x = ((Math.round(m) % 1440) + 1440) % 1440;
  return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0');
};
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const dayCount = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;

export function metres(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
export const walkMin = (a, b) => Math.max(1, Math.round((metres(a, b) * DETOUR) / WALK_M_PER_MIN));

function tzOffset(date, tz) {
  const d = new Date(date + 'T12:00:00Z');
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }).formatToParts(d).map((x) => [x.type, Number(x.value)]));
    return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - d) / 60000);
  } catch { return 0; }
}

export function sunTimes(date, lat, lng, tz) {
  const r = Math.PI / 180;
  const n = Math.floor((Date.parse(date + 'T00:00:00Z') - Date.UTC(Number(date.slice(0, 4)), 0, 0)) / 864e5);
  const g = (2 * Math.PI / 365) * (n - 1);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const c = Math.cos(90.833 * r) / (Math.cos(lat * r) * Math.cos(dec)) - Math.tan(lat * r) * Math.tan(dec);
  if (c > 1) return { rise: 720, set: 720 };
  if (c < -1) return { rise: 0, set: 1440 };
  const ha = Math.acos(c) / r, noon = 720 - 4 * lng - eq + tzOffset(date, tz);
  return { rise: Math.round(noon - 4 * ha), set: Math.round(noon + 4 * ha) };
}

// Opening hours for a date: [open, lastEntry, close] in minutes, or null when closed.
export function hoursOn(place, date) {
  if (place.onlyDates && !place.onlyDates.includes(date)) return null;
  const ex = place.dates && place.dates[date];
  if (ex === null) return null;
  const wd = new Date(date + 'T00:00:00Z').getUTCDay();
  if (!ex && place.closedDays && place.closedDays.includes(wd)) return null;
  return (ex || place.hours || ['09:00', '17:00', '18:00']).map(toMin);
}

function closedStops(pack, date, t) {
  const at = addDays(date, Math.floor(t / 1440)) + 'T' + fmt(t);
  const out = new Set();
  for (const c of (pack.transit && pack.transit.closures) || []) if (at >= c.from && at < c.to) c.stops.forEach((s) => out.add(s));
  return out;
}

function lineOption(a, b, date, t, pack) {
  let best = null;
  const shut = closedStops(pack, date, t);
  for (const line of (pack.transit && pack.transit.lines) || []) {
    const near = (p) => line.stops.map((s, i) => ({ s, i, w: walkMin(p, s) })).filter((x) => !shut.has(x.s.name)).sort((x, y) => x.w - y.w).slice(0, 3);
    for (const on of near(a)) for (const off of near(b)) {
      if (on.i === off.i) continue;
      const lo = Math.min(on.i, off.i), hi = Math.max(on.i, off.i);
      if (line.stops.slice(lo, hi + 1).some((s) => shut.has(s.name))) continue; // the line is split here
      const ride = Math.abs(off.s.at - on.s.at), min = on.w + line.wait + ride + off.w;
      if (!best || min < best.min) {
        const special = on.s.fare || off.s.fare;
        let end = line.stops[off.i > on.i ? line.stops.length - 1 : 0].name;
        if (shut.size) { // name the last stop the split service really reaches
          const step = off.i > on.i ? 1 : -1; let k = off.i;
          while (line.stops[k + step] && !shut.has(line.stops[k + step].name)) k += step;
          end = line.stops[k].name;
        }
        best = { mode: line.mode, line: line.name, min, ride, board: on.s, alight: off.s, via: on.i < off.i ? line.stops.slice(lo, hi + 1) : line.stops.slice(lo, hi + 1).reverse(), walkTo: on.w, walkFrom: off.w, towards: end, fare: special || line.fare, uncapped: !!special };
      }
    }
  }
  return best;
}

export function legBetween(a, b, date, t, pack, maxWalk) {
  const dist = metres(a, b), w = walkMin(a, b);
  const walk = { mode: 'walk', min: w, fare: 0 };
  let leg = walk;
  if (w > 12) {
    const tram = lineOption(a, b, date, t, pack);
    const bus = { mode: 'bus', min: Math.round(10 + (dist * DETOUR) / 230), fare: (pack.transit && pack.transit.busFare) || 0 };
    if (pack.stations && pack.stations.length) { // cities without a curated line: nearest stations only
      const near = (p) => pack.stations.reduce((m, s) => (metres(p, s) < metres(p, m) ? s : m));
      Object.assign(bus, { mode: 'transit', nearFrom: near(a), nearTo: near(b) });
    }
    const note = pack.transit && pack.transit.busNotes && pack.transit.busNotes[date];
    if (note) bus.note = note;
    if (b.buses || a.buses) bus.routes = b.buses || a.buses;
    const late = t % 1440 > 1410 || t >= 1440;
    if (tram && tram.walkTo + tram.walkFrom < w * 0.8 && ((w > maxWalk && tram.min < w) || tram.min + 12 < w)) leg = tram;
    else if (w > maxWalk) leg = late ? { mode: 'taxi', min: Math.round(6 + (dist * DETOUR) / 400), fare: 0, unpriced: true } : bus;
    if (leg === tram && Math.max(tram.walkTo, tram.walkFrom) > 15 && w > maxWalk && !late) leg = bus; // a bus stops closer
    if (leg === bus && tram && Math.max(tram.walkTo, tram.walkFrom) <= 15 && tram.min <= bus.min + 6 && tram.min < w) leg = tram;
  }
  return { type: 'leg', from: a, to: b, metres: Math.round(dist * DETOUR), ...leg };
}

const PACE = { relaxed: { stops: 3, start: 600, end: 1290 }, normal: { stops: 4, start: 555, end: 1320 }, full: { stops: 6, start: 525, end: 1350 } };
export const costOf = (p, trip) => { const o = (trip.prefs || {})[p.id] || {}; return o.cost ?? p.cost; };

// The hand-ordered list for this trip: the traveller's edited copy, or one supplied with the city for these dates.
// A ready list is matched by date, so a trip that covers only some of its days (or adds some) still gets it.
export function listFor(trip, pack) {
  const n = dayCount(trip.start, trip.end), ready = (pack.lists || []).find((l) => l.start <= trip.end && l.end >= trip.start);
  const onDate = (date) => { const i = dayCount(ready.start, date) - 1; return ready.days[i] || { start: '09:15', stops: [] }; };
  const days = trip.listDays && trip.listDays.length === n ? trip.listDays : ready && Array.from({ length: n }, (_, i) => onDate(addDays(trip.start, i)));
  return days ? { days, dur: (ready && ready.dur) || {}, suggested: (ready && ready.suggested) || [] } : null;
}

export function plan(trip, pack) {
  const list = trip.view === 'auto' ? null : listFor(trip, pack);
  const pace = PACE[trip.pace] || PACE.normal, maxWalk = Number(trip.maxWalk) || 25;
  const n = dayCount(trip.start, trip.end), prefs = trip.prefs || {};
  const tz = pack.tz || 'UTC', hotel = trip.hotel, hubIn = trip.arriveAt, hubOut = trip.departFrom;
  const all = [...pack.places, ...(trip.extra || [])].filter((p) => (list || !(prefs[p.id] || {}).skip) && (list || !p.listOnly || (prefs[p.id] || {}).must));
  const openDays = (p) => { let c = 0; for (let i = 0; i < n; i++) if (hoursOn(p, addDays(trip.start, i))) c++; return c; };
  const isPaid = (p) => p.paid || costOf(p, trip) > 0;
  const quota = { save: 1, mix: Math.max(1, n - 1), all: 99 }[trip.budget] ?? 1;
  const must = (p) => (prefs[p.id] || {}).must || (prefs[p.id] || {}).day != null;
  const chosenPaid = new Set(all.filter((p) => isPaid(p) && openDays(p)).sort((x, y) => must(y) - must(x) || y.priority - x.priority)
    .filter((p, i) => i < quota || must(p)).map((p) => p.id));
  const pool = all.filter((p) => openDays(p) && (!isPaid(p) || chosenPaid.has(p.id)));
  const used = new Set(), days = [];
  let lateNight = false;

  for (let i = 0; i < n; i++) {
    const own = list && list.days[i];
    const date = addDays(trip.start, i), sun = sunTimes(date, pack.lat, pack.lng, tz);
    const first = i === 0, last = i === n - 1, items = [];
    let t = own ? toMin(own.start || '09:15') : lateNight ? Math.max(630, pace.start) : pace.start, pos = hotel, stops = 0, hadLunch = false, hadDinner = false;
    lateNight = false;
    const event = (pack.events || []).filter((e) => e.date === date && (trip.events || {})[e.id]).sort((x, y) => toMin(x.start) - toMin(y.start))[0];
    const travel = (to, walkCap = maxWalk) => {
      if (metres(pos, to) < 60) { pos = to; return; }
      const leg = legBetween(pos, to, date, t, pack, walkCap);
      items.push({ ...leg, start: t, end: t + leg.min }); t += leg.min; pos = to;
    };
    const add = (o, min) => { items.push({ ...o, start: t, end: t + min }); t += min; };

    if (first) {
      t = toMin(trip.arriveTime);
      items.push({ type: 'arrive', title: 'Arrive at ' + hubIn.name, start: t, end: t + 10, at: hubIn });
      t += 10; pos = hubIn; travel(hotel, 10);
      const ready = t >= toMin(trip.checkIn || '15:00');
      add({ type: 'hotel', title: (ready ? 'Check in at ' : 'Leave bags at ') + hotel.name, at: hotel }, ready ? 30 : 15);
      hadLunch = t > 840; hadDinner = t > 1230;
    }

    let limit = pace.end;
    if (event) {
      const toEvent = legBetween(hotel, event, date, toMin(event.arrive || event.start), pack, maxWalk);
      limit = toMin(event.arrive || event.start) - toEvent.min;
    }
    if (last) {
      const dep = toMin(trip.departTime), out = legBetween(hotel, hubOut, date, dep - 60, pack, 10);
      limit = Math.min(limit, dep - (hubOut.buffer || 25) - out.min - 5);
      if (limit - t < 60) t = Math.max(360, limit - 30);
      add({ type: 'hotel', title: 'Check out' + (limit - t > 90 ? ' and leave bags at ' : ' of ') + hotel.name, at: hotel }, 15);
    }
    const dinnerAt = event && toMin(event.start) < 1290 ? Math.max(1020, limit - 135) : 1110;
    const sightLimit = event ? limit - 45 : limit;
    let guard = 0, over = 0;
    if (own) {
      for (const s of own.stops) {
        if (s.meal) { add({ type: 'meal', title: s.meal, at: pos }, s.dur || 50); continue; }
        const p = all.find((x) => x.id === s); if (!p) continue;
        travel(p);
        const h = hoursOn(p, date), opens = h ? h[0] : 0, dur = (prefs[p.id] || {}).dur || list.dur[p.id] || p.dur;
        if (opens > t && opens - t <= 90) { if (opens - t >= 10) add({ type: 'free', title: 'Wait for opening, or a coffee nearby', at: pos }, opens - t); else t = opens; }
        const warn = !h ? 'Closed on this day.' : t < h[0] ? `Opens at ${fmt(h[0])}.` : t > h[1] ? `Last entry is ${fmt(h[1])}.` : t + dur > h[2] ? `Closes at ${fmt(h[2])}.` : p.daylight && (t + dur > sun.set + 30 || t < sun.rise - 20) ? 'It will be dark by then.' : '';
        add({ type: 'stop', place: p, title: p.name, at: p, cost: costOf(p, trip), paid: isPaid(p), warn, suggested: list.suggested.includes(p.id) }, dur);
        used.add(p.id); t += 2;
      }
      const home = event || last ? (metres(pos, hotel) < 60 ? 0 : legBetween(pos, hotel, date, t, pack, maxWalk).min) : 0;
      if (event || last) over = Math.max(0, t + home - limit);
    }

    while (!own && t < sightLimit - 15 && guard++ < 40) {
      if (!hadLunch && t >= 715) { if (t <= 885 && t + 45 <= sightLimit) add({ type: 'meal', title: 'Lunch', at: pos }, 50); hadLunch = true; continue; }
      if (!hadDinner && t >= dinnerAt - 20) { if (t + 60 <= limit) add({ type: 'meal', title: 'Dinner', at: pos }, 70); hadDinner = true; continue; }
      let best = null;
      if (stops < pace.stops) for (const p of pool) {
        if (used.has(p.id)) continue;
        const pr = prefs[p.id] || {};
        if (pr.day != null && pr.day !== i) continue;
        const h = hoursOn(p, date); if (!h) continue;
        const leg = metres(pos, p) < 60 ? { min: 0 } : legBetween(pos, p, date, t, pack, maxWalk);
        const dur = pr.dur || p.dur, start = Math.max(t + leg.min, h[0], p.daylight ? sun.rise : 0), end = start + dur;
        const back = last ? legBetween(p, hotel, date, end, pack, maxWalk).min : 0;
        if (start > h[1] || end > h[2] || end + back > sightLimit || (p.daylight && end > sun.set + 15)) continue;
        if (!hadLunch && end > 870 && start < 720) continue;
        if (!hadDinner && end > dinnerAt + 45) continue;
        const wait = start - t - leg.min; if (wait > 60) continue;
        const score = p.priority * 12 + (pr.must ? 40 : 0) + (pr.day === i ? 60 : 0) + 12 / openDays(p) + (p.daylight ? 5 : 0) + (p.early && start <= h[0] + 45 ? 25 : 0) - leg.min * 0.8 - wait * 0.7;
        if (!best || score > best.score) best = { p, start, dur, score };
      }
      if (best) {
        travel(best.p);
        if (best.start - t >= 15) add({ type: 'free', title: 'Coffee or a look around nearby', at: pos }, best.start - t); else t = Math.max(t, best.start);
        const cost = costOf(best.p, trip);
        add({ type: 'stop', place: best.p, title: best.p.name, at: best.p, cost, paid: isPaid(best.p) }, best.dur);
        used.add(best.p.id); stops++; t += 5; continue;
      }
      const next = !hadLunch && t < 715 ? 720 : !hadDinner && t < dinnerAt ? dinnerAt : null;
      if (next == null || next >= sightLimit) break;
      if (next - t >= 90 && metres(pos, hotel) > 60 && !last) travel(hotel);
      if (next > t) add({ type: 'free', title: metres(pos, hotel) < 60 ? 'Rest at the hotel' : 'Free time nearby', at: pos }, next - t);
    }

    if (event) {
      travel(hotel);
      const toEvent = legBetween(hotel, event, date, limit, pack, maxWalk);
      const leave = Math.max(t, toMin(event.arrive || event.start) - toEvent.min);
      if (leave - t >= 10) add({ type: 'free', title: 'Rest and wrap up warm', at: hotel }, leave - t);
      travel(event);
      t = Math.max(t, toMin(event.arrive || event.start));
      const stop = toMin(event.end) + (toMin(event.end) < toMin(event.start) ? 1440 : 0);
      items.push({ type: 'event', title: event.name, event, at: event, cost: ((trip.eventCost || {})[event.id]) ?? event.cost, start: t, end: stop });
      t = stop; travel(hotel); lateNight = t > 1440;
    } else if (last) {
      travel(hotel);
      const dep = toMin(trip.departTime), out = legBetween(hotel, hubOut, date, dep - 60, pack, 10);
      const leave = Math.max(t, dep - (hubOut.buffer || 25) - out.min);
      if (leave - t >= 5) add({ type: 'hotel', title: items.some((x) => x.type === 'leg') ? 'Collect your bags' : 'Time before you leave', at: hotel }, leave - t);
      travel(hubOut, 10);
      items.push({ type: 'depart', title: 'Depart from ' + hubOut.name, at: hubOut, start: dep, end: dep });
    } else travel(hotel);

    const legs = items.filter((x) => x.type === 'leg');
    const cap = (pack.transit && pack.transit.dayCap) || Infinity;
    const capped = legs.filter((l) => !l.uncapped).reduce((s, l) => s + l.fare, 0);
    const fares = Math.min(capped, cap) + legs.filter((l) => l.uncapped).reduce((s, l) => s + l.fare, 0);
    days.push({
      date, sun, items, over, faresEach: fares, capUsed: capped > cap,
      ticketsEach: items.reduce((s, x) => s + (x.cost || 0), 0),
      walkKm: legs.reduce((s, l) => s + (l.mode === 'walk' ? l.metres : ((l.walkTo || 0) + (l.walkFrom || 0)) * WALK_M_PER_MIN), 0) / 1000,
      alerts: (pack.alerts || []).filter((a) => a.date === date), outside: !!pack.valid && (date < pack.valid.from || date > pack.valid.to),
    });
  }

  const people = Number(trip.people) || 1, sum = (f) => days.reduce((s, d) => s + f(d), 0);
  const booked = (trip.booked || []).reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const costs = { booked, tickets: sum((d) => d.ticketsEach) * people, transport: sum((d) => d.faresEach) * people, food: (Number(trip.foodPerDay) || 0) * people * n };
  costs.total = costs.booked + costs.tickets + costs.transport + costs.food;
  costs.each = costs.total / people;
  const unpriced = days.flatMap((d) => d.items).filter((x) => x.type === 'stop' && x.cost == null).map((x) => x.title);
  return { days, costs, unpriced, list: !!list, left: all.filter((p) => !used.has(p.id)) };
}
