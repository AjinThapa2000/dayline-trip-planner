// Loads city data. Curated packs come from /data; any other city is built from free, key-less open data.
import { metres } from './engine.js';

const json = async (url, opt) => { const r = await fetch(url, opt); if (!r.ok) throw new Error(`${new URL(url, location.href).host} answered ${r.status}`); return r.json(); };
const EURO = 'AT BE HR CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES'.split(' ');
const MONEY = { GB: 'GBP', US: 'USD', NP: 'NPR', IN: 'INR', JP: 'JPY', CH: 'CHF', NO: 'NOK', SE: 'SEK', DK: 'DKK', PL: 'PLN', CZ: 'CZK', HU: 'HUF', TR: 'TRY', AU: 'AUD', NZ: 'NZD', CA: 'CAD', TH: 'THB', AE: 'AED', SG: 'SGD', IS: 'ISK', MA: 'MAD', RO: 'RON' };

export const listPacks = () => json('data/packs.json');
export const loadPack = (file) => json(file);

export async function findCity(name) {
  const r = await json('https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=' + encodeURIComponent(name));
  return (r.results || []).map((x) => ({ name: x.name, region: [x.admin1, x.country].filter(Boolean).join(', '), country: x.country || '', cc: x.country_code, lat: x.latitude, lng: x.longitude, tz: x.timezone || 'UTC' }));
}

export async function findAddress(q, near) {
  const d = 0.4, box = near ? `&viewbox=${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}&bounded=1` : '';
  const r = await json('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=' + encodeURIComponent(q) + box);
  return r.map((x) => ({ name: x.name || x.display_name.split(',')[0], detail: x.display_name, lat: Number(x.lat), lng: Number(x.lon) }));
}

const DUR = { museum: 100, gallery: 75, zoo: 150, viewpoint: 30, castle: 100, monument: 25, place_of_worship: 35 };
const SKIP = /(railway|metro|subway|bus) station|\b(school|university|embassy|hotel|company|campus|hospital|city wall|defensive barrier)\b/i;

export async function buildPack(city) {
  const at = `${city.lat},${city.lng}`, near = `(around:7000,${at})["wikidata"]`;
  const q = `[out:json][timeout:40];(nwr["tourism"~"^(attraction|museum|gallery|viewpoint|zoo)$"]${near};nwr["historic"]["historic"!~"^(memorial|wayside_cross|wayside_shrine|tomb|citywalls)$"]${near};nwr["amenity"="place_of_worship"]${near};);out center tags 3000;`
    + `(nwr["railway"="station"]["name"](around:9000,${at});nwr["aeroway"="aerodrome"]["iata"](around:45000,${at}););out center tags 600;`;
  let raw;
  for (const host of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
    try { raw = await json(host, { method: 'POST', body: new URLSearchParams({ data: q }) }); break; } catch (e) { if (host.includes('kumi')) throw new Error('The free map service is busy. Wait a minute and try again.'); }
  }
  const el = raw.elements.map((e) => ({ g: e.tags || {}, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon })).filter((e) => e.lat != null);
  const label = (g) => g['name:en'] || g.name || '';
  const isHub = (e) => e.g.railway === 'station' || e.g.aeroway === 'aerodrome';

  const byId = new Map();
  for (const e of el) if (!isHub(e) && label(e.g)) {
    const id = e.g.wikidata.split(';')[0];
    e.names = Object.keys(e.g).filter((k) => k.startsWith('name:')).length + (e.g.tourism ? 6 : 0) + (e.g.wikipedia ? 4 : 0);
    if (/^Q\d+$/.test(id) && (!byId.has(id) || byId.get(id).names < e.names)) byId.set(id, e);
  }
  const ids = [...byId].sort((a, b) => b[1].names - a[1].names).slice(0, 200).map((x) => x[0]);
  const facts = {};
  await Promise.all([0, 50, 100, 150].map(async (i) => {
    const part = ids.slice(i, i + 50); if (!part.length) return;
    const r = await json('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&origin=*&props=sitelinks%7Cdescriptions&languages=en&sitefilter=&ids=' + part.join('%7C'));
    for (const [k, v] of Object.entries(r.entities || {})) facts[k] = { fame: Object.keys(v.sitelinks || {}).length, text: v.descriptions?.en?.value || '', wiki: v.sitelinks?.enwiki?.title };
  }));
  const ranked = ids.filter((id) => facts[id] && !SKIP.test(facts[id].text)).sort((a, b) => facts[b].fame - facts[a].fame).slice(0, 28);
  const places = ranked.map((id, i) => {
    const { g, lat, lng } = byId.get(id), f = facts[id];
    const kind = g.amenity === 'place_of_worship' ? 'place_of_worship' : DUR[g.tourism] ? g.tourism : g.historic;
    const outdoor = g.tourism === 'viewpoint' || ['monument', 'ruins', 'archaeological_site'].includes(g.historic);
    const paid = g.fee === 'yes' || (g.fee !== 'no' && ['museum', 'gallery', 'zoo', 'castle'].includes(kind));
    return {
      id: 'q' + id.slice(1), name: label(g), area: (kind || 'sight').replace(/_/g, ' '), lat, lng, dur: DUR[kind] || 50, cost: g.fee === 'no' ? 0 : null, paid,
      priority: i < 6 ? 5 : i < 14 ? 4 : 3, hours: outdoor ? ['08:00', '19:00', '21:00'] : ['10:00', '16:00', '17:00'], daylight: outdoor,
      tip: f.text ? f.text[0].toUpperCase() + f.text.slice(1) + '.' : '',
      check: (g.opening_hours ? `OpenStreetMap lists hours as "${g.opening_hours}".` : 'Opening hours are assumed.') + ' Confirm hours and price before you go.',
      url: f.wiki ? 'https://en.wikipedia.org/wiki/' + encodeURIComponent(f.wiki.replace(/ /g, '_')) : 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(label(g) + ' ' + city.name),
    };
  });
  if (!places.length) throw new Error(`No well-known sights were found around ${city.name}. Try the nearest larger city.`);

  const seen = new Set(), pts = el.filter(isHub).map((e) => ({ name: e.g.name || label(e.g), lat: e.lat, lng: e.lng, air: e.g.aeroway === 'aerodrome', big: Object.keys(e.g).length + (e.g.wikidata ? 5 : 0) + (/subway|light_rail/.test(e.g.station || '') ? -30 : 0) }))
    .filter((h) => h.name && !seen.has(h.name) && seen.add(h.name));
  const trains = pts.filter((h) => !h.air), air = pts.filter((h) => h.air);
  const hubs = [...trains.sort((a, b) => b.big - a.big).slice(0, 8).map((h) => ({ name: h.name, lat: h.lat, lng: h.lng, buffer: 25 })), ...air.slice(0, 4).map((h) => ({ name: h.name, lat: h.lat, lng: h.lng, buffer: 120 })), { name: city.name + ' centre', lat: city.lat, lng: city.lng, buffer: 20 }];
  return {
    id: 'auto-' + city.lat.toFixed(2) + '_' + city.lng.toFixed(2), auto: true, name: city.name, country: city.country, city, lat: city.lat, lng: city.lng, tz: city.tz, currency: MONEY[city.cc] || (EURO.includes(city.cc) ? 'EUR' : 'USD'),
    hubs, stations: trains.map(({ name, lat, lng }) => ({ name, lat, lng })).filter((s) => metres(s, city) < 9000), transit: { busFare: 0, dayCap: 0 }, places, events: [], alerts: [],
  };
}

export async function weather(pack, start, end) {
  const r = await json(`https://api.open-meteo.com/v1/forecast?latitude=${pack.lat}&longitude=${pack.lng}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_gusts_10m_max&timezone=auto&wind_speed_unit=mph&start_date=${start}&end_date=${end}`);
  const d = r.daily, out = {};
  d.time.forEach((t, i) => { if (d.temperature_2m_max[i] != null) out[t] = { code: d.weather_code[i], hi: d.temperature_2m_max[i], lo: d.temperature_2m_min[i], rain: d.precipitation_probability_max[i], gust: d.wind_gusts_10m_max[i] }; });
  return out;
}
