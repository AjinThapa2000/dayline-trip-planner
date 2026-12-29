# Dayline trip planner

**Live app: https://ajinthapa2000.github.io/dayline-trip-planner/**

Plan a city trip day by day: what to see, how to get there, and what it costs.

- Builds the itinerary from your arrival and departure times, hotel, opening hours, daylight and walking distance.
- Shows where to board, which direction to travel and where to get off (Edinburgh trams), or the nearest stations and a live Google Maps route (everywhere else).
- Adds up travel, hotel, tickets, fares and food, in total and per person.
- Keeps photo and video ideas for each stop in their own Photos section, with example photos from Wikimedia Commons and advice for the light at that time.
- Gives couple photo ideas for outdoor places. In Edinburgh, most link to real couple shoots on the photographers' own sites.
- Shows the forecast when your trip is within about two weeks.
- Works on phones and desktops. No account, no API keys, no build step.

## Cities

**Edinburgh** has hand-checked hours and fares for winter 2026/27, including Hogmanay closures.
**Any other city** is built from open data. Its opening hours and prices are not checked, so the app asks you to confirm them.

To add a checked city, copy `data/edinburgh.json`, change its contents, and list it in `data/packs.json`.

## Privacy

Trips are saved only in your browser. "Copy trip link" puts the trip after the `#` in the address, which browsers do not send to the server, but anyone with the link can read it. Do not commit your own trip file; `my-trip*` is ignored by git. Searches go to Open-Meteo, OpenStreetMap (Nominatim and Overpass), Wikidata and Wikimedia Commons.

## Run and test

```
node serve.mjs
npm test
```

## Publish your own copy on GitHub Pages

Push to GitHub, then choose **Settings > Pages > Deploy from a branch > main / (root)**.

## Data

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Weather and city search by [Open-Meteo](https://open-meteo.com/). Place descriptions from [Wikidata](https://www.wikidata.org/). Example photos from [Wikimedia Commons](https://commons.wikimedia.org/), credited under each photo.
