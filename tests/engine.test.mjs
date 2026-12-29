import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plan, legBetween, sunTimes, hoursOn, fmt, toMin } from '../js/engine.js';

const pack = JSON.parse(readFileSync(new URL('../data/edinburgh.json', import.meta.url)));
const [waverley, haymarket] = pack.hubs;
const hotel = { name: 'Test Hotel', lat: 55.9461, lng: -3.2183 };
const trip = (o = {}) => ({ start: '2026-12-30', end: '2027-01-02', arriveTime: '16:00', departTime: '12:00', arriveAt: waverley, departFrom: waverley, hotel, people: 2, view: 'auto', pace: 'normal', budget: 'save', maxWalk: 25, foodPerDay: 40, events: { 'street-party': true }, booked: [{ label: 'Train', amount: 100 }], ...o });
const each = (r, f) => r.days.forEach((d) => d.items.forEach((x) => f(x, d)));

for (const pace of ['relaxed', 'normal', 'full']) for (const budget of ['save', 'mix', 'all']) test(`valid plan: ${pace}/${budget}`, () => {
  const r = plan(trip({ pace, budget }), pack), seen = new Set();
  assert.equal(r.days.length, 4);
  for (const d of r.days) for (let i = 1; i < d.items.length; i++) assert.ok(d.items[i].start >= d.items[i - 1].end, `${d.date} overlap at ${d.items[i].title || 'leg'} ${fmt(d.items[i].start)}`);
  each(r, (x, d) => {
    if (x.type !== 'stop') return;
    assert.ok(!seen.has(x.place.id)); seen.add(x.place.id);
    const h = hoursOn(x.place, d.date);
    assert.ok(h && x.start >= h[0] && x.start <= h[1] && x.end <= h[2], `${x.title} outside hours`);
    if (x.place.daylight) assert.ok(x.start >= d.sun.rise && x.end <= d.sun.set + 15, `${x.title} in the dark`);
  });
});
test('must-see castle is planned, party reached on time, train is caught', () => {
  const r = plan(trip(), pack), a = r.days.flatMap((d) => d.items);
  assert.ok(a.some((x) => x.type === 'stop' && x.place.id === 'castle'));
  assert.equal(fmt(a.find((x) => x.type === 'event').start), '20:00');
  const l = r.days[3].items; assert.ok(l.at(-2).end <= toMin('12:00') - 20);
});
test('tram works before the closure and is split after it', () => {
  const shore = { lat: 55.975, lng: -3.167 };
  assert.equal(legBetween(haymarket, shore, '2026-12-30', toMin('16:00'), pack, 25).mode, 'tram');
  assert.notEqual(legBetween(haymarket, shore, '2026-12-30', toMin('19:00'), pack, 25).mode, 'tram');
  const air = legBetween(haymarket, pack.hubs[2], '2026-12-31', toMin('10:00'), pack, 25);
  assert.equal(air.mode, 'tram'); assert.equal(air.fare, 7.9);
});
test('costs add up and fares respect the cap', () => {
  const r = plan(trip(), pack), c = r.costs;
  assert.ok(Math.abs(c.total - (c.booked + c.tickets + c.transport + c.food)) < 1e-9);
  assert.equal(c.food, 320); r.days.forEach((d) => assert.ok(d.faresEach <= 5.7));
});
test('skip, pin and one-day or early-train trips behave', () => {
  const r = plan(trip({ prefs: { castle: { skip: true }, nms: { day: 1 } } }), pack);
  each(r, (x) => assert.notEqual(x.place && x.place.id, 'castle'));
  assert.ok(r.days[1].items.some((x) => x.place && x.place.id === 'nms'));
  const e = plan(trip({ departTime: '08:00' }), pack).days[3].items;
  for (let i = 1; i < e.length; i++) assert.ok(e[i].start >= e[i - 1].end);
  const s = plan(trip({ end: '2026-12-30', arriveTime: '09:00', departTime: '20:00', events: {} }), pack);
  assert.equal(s.days.length, 1);
});
test('Edinburgh midwinter sun times are right within 5 minutes', () => {
  const s = sunTimes('2026-12-31', 55.95, -3.19, 'Europe/London');
  assert.ok(Math.abs(s.rise - toMin('08:44')) < 5 && Math.abs(s.set - toMin('15:48')) < 6, fmt(s.rise) + ' ' + fmt(s.set));
});
test('unknown prices are reported, never counted as free', () => {
  const places = pack.places.map((p) => (p.id === 'nms' ? { ...p, cost: null } : p));
  assert.ok(plan(trip(), { ...pack, places }).unpriced.includes('National Museum of Scotland'));
});
test('dates beyond the checked hours are flagged', () => {
  assert.ok(plan(trip({ start: '2027-07-01', end: '2027-07-02', events: {} }), pack).days.every((d) => d.outside));
  assert.ok(plan(trip(), pack).days.every((d) => !d.outside));
});
test('the places list includes every stop, in opening hours, and fits each day', () => {
  const r = plan(trip({ view: 'list' }), pack), L = pack.lists[0], got = r.days.flatMap((d) => d.items).filter((x) => x.type === 'stop');
  assert.deepEqual(got.map((x) => x.place.id), L.days.flatMap((d) => d.stops).filter((s) => typeof s === 'string'));
  assert.deepEqual(got.filter((x) => x.warn).map((x) => `${x.title} ${fmt(x.start)} ${x.warn}`), []);
  assert.deepEqual(r.days.map((d) => d.over), [0, 0, 0, 0]);
  for (const d of r.days) for (let i = 1; i < d.items.length; i++) assert.ok(d.items[i].start >= d.items[i - 1].end);
});
test('a bus beats a tram that leaves a long walk', () => {
  const zoo = pack.places.find((p) => p.id === 'zoo-lanterns'), leg = legBetween(hotel, zoo, '2027-01-01', toMin('18:00'), pack, 25);
  assert.equal(leg.mode, 'bus'); assert.equal(leg.routes, '12, 26 and 31');
});
test('outdoor photo places on the list are all visited in daylight', () => {
  for (const d of plan(trip({ view: 'list' }), pack).days) for (const x of d.items) if (x.type === 'stop' && x.place.daylight) assert.ok(x.start >= d.sun.rise - 5 && x.end <= d.sun.set, `${x.title} ${fmt(x.start)}`);
});

test('couple photo ideas have poses and safe links', () => {
  const pack = JSON.parse(readFileSync(new URL('../data/edinburgh.json', import.meta.url)));
  const own = pack.places.filter((p) => p.couple);
  assert.ok(own.length >= 8);
  for (const p of own) {
    assert.ok(p.couple.poses.length >= 2, p.id);
    for (const [name, url] of p.couple.refs) { assert.ok(name, p.id); assert.match(url, /^https:\/\//, p.id); }
  }
});

test('the places list still shows when the trip dates differ by a day or two', () => {
  const at = (start, end) => plan(trip({ start, end, view: 'list' }), pack);
  const names = (d) => d.items.filter((x) => x.type === 'stop').map((x) => x.place.id);
  const full = at('2026-12-30', '2027-01-02');
  assert.ok(full.list);
  for (const [s, e] of [['2026-12-31', '2027-01-02'], ['2026-12-30', '2027-01-01'], ['2026-12-29', '2027-01-03']]) {
    const r = at(s, e); assert.ok(r.list, s);
    for (const d of r.days) { const same = full.days.find((x) => x.date === d.date); assert.deepEqual(names(d), same ? names(same) : [], d.date); }
  }
  assert.ok(!at('2027-06-01', '2027-06-03').list);
});
