// Example photos from Wikimedia Commons, plus photo and video tips for each stop.
import { metres, fmt } from './engine.js';

const KEY = 'dayline-photos-3', memory = new Map();
let cache = {}; try { cache = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* storage is optional */ }
let queue = Promise.resolve();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (html) => (new DOMParser().parseFromString(html || '', 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim();

// One request at a time, spaced out: Commons refuses bursts.
function ask(search) {
  const run = queue.then(async () => {
    const q = new URLSearchParams({ action: 'query', format: 'json', origin: '*', generator: 'search', gsrnamespace: 6, gsrlimit: 12, gsrsearch: 'filetype:bitmap ' + search, prop: 'imageinfo|coordinates', iiprop: 'url|size|mime|extmetadata', iiurlwidth: 500, iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl', colimit: 12 });
    const r = await fetch('https://commons.wikimedia.org/w/api.php?' + q);
    if (!r.ok) throw new Error(r.status === 429 ? 'The photo library is busy.' : 'The photo library did not answer.');
    return Object.values((await r.json()).query?.pages || {}).sort((a, b) => a.index - b.index);
  });
  queue = run.catch(() => {}).then(() => wait(900));
  return run;
}
const NOT_PHOTO = /\b(map|plan|diagram|logo|engraving|drawing|painting|etching|lithograph|print|poster|coat of arms|stamp)\b/i;
function tidy(pages, place, seen) {
  const out = [];
  for (const p of pages) {
    const i = p.imageinfo?.[0], c = p.coordinates?.[0], m = i?.extmetadata || {};
    if (!i?.thumburl || i.mime !== 'image/jpeg' || i.width < 1000 || i.width / i.height > 2.4 || i.height / i.width > 1.8 || NOT_PHOTO.test(p.title) || seen.has(p.title)) continue;
    const at = c ? { lat: c.lat, lng: c.lon } : null;
    if (at && metres(at, place) > 6000) continue; // same name, different place
    seen.add(p.title);
    out.push({ title: p.title.replace(/^File:|\.[a-z]+$/gi, '').replace(/_/g, ' '), src: i.thumburl, page: i.descriptionurl, by: text(m.Artist?.value).slice(0, 60) || 'Unknown author', licence: text(m.LicenseShortName?.value) || 'See source', at });
  }
  return out;
}
export function photosFor(place, city) {
  const id = city + ':' + place.id;
  if (cache[id]) return Promise.resolve(cache[id]);
  if (!memory.has(id)) memory.set(id, (async () => {
    const seen = new Set(), name = place.photoQuery || `intitle:"${place.name.replace(/"/g, '')}"`;
    let list = tidy(await ask(`${name} incategory:"Quality images"`), place, seen);
    if (list.length < 3) list = list.concat(tidy(await ask(`${name} nearcoord:3km,${place.lat},${place.lng}`), place, seen));
    list = list.slice(0, 4);
    cache[id] = list;
    const keys = Object.keys(cache); if (keys.length > 80) delete cache[keys[0]];
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* storage is optional */ }
    return list;
  })().catch((e) => { memory.delete(id); throw e; }));
  return memory.get(id);
}

const KINDS = {
  indoor: { photo: ['Turn the flash off and raise ISO instead. Ask staff first if signs are unclear.', 'Use one strong object with a plain background, then add a person for scale.'], video: ['Walk slowly along one line, such as an aisle or staircase, for 8 to 10 seconds.', 'Record a little room sound to use under your cuts.'] },
  view: { photo: ['Put something close, such as a railing or a person, in front of the wide view.', 'Take one wide shot, then zoom in on a single landmark.'], video: ['Hold still for 10 seconds, or pan slowly in one direction only.', 'A 5 to 10 minute time-lapse works well as the light changes.'] },
  sacred: { photo: ['Stand on the centre line for symmetry, then look up for ceiling detail.', 'Do not photograph people at prayer, and follow any signs.'], video: ['Start on a detail and tilt up slowly to show the height.', 'Keep the phone silent and skip narration inside.'] },
  street: { photo: ['Shoot from a corner or low down so the lines of the street lead in.', 'Wait for one person to walk into the frame.'], video: ['Film a wide shot, a mid shot and a close detail. They cut together easily.', 'Try a reveal: start behind a wall or doorway and step out.'] },
};
const kindOf = (p) => (/museum|gallery|castle|illusion/i.test(p.area + ' ' + p.name) ? 'indoor' : /viewpoint|hill|seat|garden|zoo/i.test(p.area + ' ' + p.name) ? 'view' : /worship|cathedral|church|temple|basilica/i.test(p.area + ' ' + p.name) ? 'sacred' : 'street');

const COUPLE = {
  view: ['Stand close together to one side, with the view filling the rest of the frame.', 'Face each other instead of the camera, then take one from behind as you both look out.'],
  street: ['Walk hand in hand towards the camera and take a burst.', 'Keep the camera low and well back, so the street leads up to you.'],
};
// Poses for two people. Checked places have their own, with links to real shoots there.
export function coupleFor(place) {
  if (place.couple) return { poses: place.couple.poses, refs: place.couple.refs || [], general: false };
  const poses = place.pay === 'food' ? null : COUPLE[kindOf(place)];
  return poses ? { poses, refs: [], general: true } : null;
}

export function tipsFor(place, start, sun) {
  const own = place.shoot, base = own || KINDS[kindOf(place)];
  let light;
  if (start > sun.set + 45 || start < sun.rise - 45) light = 'It is dark at this time. Use night mode, rest the phone on a wall, and look for lit windows and wet reflections.';
  else if (start > sun.set - 10) light = 'Blue hour: the sky stays deep blue for about 30 to 40 minutes after sunset, which suits lit buildings.';
  else if (start > sun.set - 90) light = `Low, warm light is close. Sunset is at ${fmt(sun.set)}, so shoot the main view first.`;
  else if (start < sun.rise + 75) light = 'Early light is soft and there are fewer people. Shoot the busiest view first.';
  else light = `Daylight. For warmer light, come back in the last hour before sunset (${fmt(sun.set)}).`;
  return { light, photo: base.photo, video: base.video, general: !own };
}
