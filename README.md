# World Through Time

An interactive globe for exploring how the Earth, and later its people, changed over time. It is built one topic at a time. [STATUS.md](STATUS.md) shows what is done and what is next.

This is a personal, non-commercial project. No geologist, historian or community representative has reviewed it.

## What works now

Four of the five topics have a first version. Population genetics is planned.

| Topic | Sections |
|---|---|
| Geological evolution | Pangaea, Gondwana, India's journey, mountains, and coastlines after the last ice age |
| Human evolution and migration | African origins, migration across continents, early settlements, voluntary and forced migrations |
| Civilizations and political history | Ancient civilizations, empires, rulers, wars and colonies, modern countries |
| Cultural evolution | Languages, first beliefs (burials, spirits, nature worship), world religions, how religions spread, trade routes, cultural exchange |

- The title and the topic sit at the top left. Under them, a card lists every event of the section; the chosen one opens with its story, how sure we are, and the quote with its source. The card scrolls by itself, and the globe has the rest of the screen. The first colour set, **Paper**, is a warm off-white chosen to be easy on the eyes.
- Drag the timeline to move through time, or press **Play** for a guided journey. It moves from event to event, draws arrows from place to place, and waits while you read. Opening **Evidence** or **Read more** pauses it.
- Play never changes the size of the globe. Zoom with **+** and **−**, a scroll or a pinch, and **Fit** shows the whole globe again. Events with a close-up have a **Zoom in here** button.
- Zoom in to see more detail. The globe is a NASA satellite picture; sharper pieces load only where you look.
- Use the arrows to go from event to event. Every event shows its date, how sure we are and why, and an exact quote with a link to the source.
- Debated events show **Where experts disagree**: the main views, each with its source.
- **Before** and **After** compare the borders around an event.
- Tap a state to see its name and how long it is on the map. Tap a named dot to open its event.
- **Map options** changes the colours (white, cream, blue, teal or black), explains them and lists the data. For geology it also switches to two plainer maps from other teams.

## Run it

You need Node 22.18 or newer.

```sh
npm install
npm run dev      # open the address it prints
npm run check    # type checks and tests
npm run build    # checks, then writes the site to dist/
npm run status   # rewrites STATUS.md from src/content/topics.json
```

The built site is only static files, so any web host works. It needs a browser with WebGL 2.

## Where things are

| Path | What it holds |
|---|---|
| `src/content/geology.json`, `people.json`, `politics.json`, `culture.json` | Events, quotes, sources, sections, dots and routes, one file for each topic |
| `src/content/topics.json` | Topic list and progress, used by the app and by STATUS.md |
| `src/globe.ts`, `src/shaders.ts` | Draw the globe with three.js. Plates move on the graphics card |
| `src/landscapes.ts` | Loads the height maps of the past as they are needed, and holds their colours |
| `src/photo.ts` | Loads sharp pieces of the satellite picture for the part of the globe in view |
| `src/content.ts` | The shape of the topic files, and how their dates become timeline positions |
| `src/states.ts` | Paints the states of a year onto the globe |
| `src/overlays.ts` | Dots and routes |
| `src/plates.ts` | Reads the plate files and does the rotation maths |
| `public/data/` | Map data made by the four scripts below |
| `tools/build_landscapes.py` | Rebuilds the height maps of the past and the pieces that carry them |
| `tools/build_photo.py` | Cuts the satellite picture into a base map and sharp pieces |
| `tools/build_geology.py` | Rebuilds the plain outlines and the coastline map |
| `tools/build_history.py` | Rebuilds the states, dated finds, languages and mapped roads |

The scripts list their downloads at the top of the file.

The tests compare plate positions with the [GPlates web service](https://gws.gplates.org) at five dates in all three models. They must match to within 0.5 degrees; the largest difference now is 0.002.

## Rules for content

- Every claim needs a source, an exact quote, a confidence level and the reason for it.
- If sources disagree, show the disagreement. Don't pick a winner. Use `views` for a debate with named sides.
- Mark our own calculations as ours.
- If nothing reliable exists, say so. Don't fill the gap.

## Known limits

### Geology

- Old heights and shorelines are **one team's estimate** (Scotese and Wright). Small details can be wrong.
- There is one height map for every 5 million years. The steps between are our own blend, not data. Where plates collide, the blend can look smeared.
- The two plain maps show **today's outlines** moved with the plates, without mountains or old shorelines.
- On old maps, colour shows height only, not plants, deserts or ice. The last 2.5 million years fade into a satellite picture of today.
- Before about 320 million years ago, positions are much less certain.
- The two plain maps come from related research. They mostly differ in where the continents sat on the globe, not in how they sat next to each other.
- The coastline map moves in 500-year steps with cells a few kilometres wide, and does not show ice sheets.

### People, politics and culture

- **The ground is a photo from July 2004.** It shows today's fields, cities, deserts and lakes at every date, because no map shows how all of them looked in the past.
- **Borders are approximate.** Land without colour was not empty: the border data has no state there. This affects Africa, the Americas and Australia most.
- The border data has mistakes, for example some countries that appear a few years late. The app points out the ones we found, in the events and under **Map options**. We did not change the data.
- Modern borders in dispute follow the data, not a view of ours.
- The border data counts an occupied country as part of the occupier. Czechoslovakia, for example, is Soviet on the map from 1969 to 1991.
- Small dots show where someone has dug and dated a find. They do not show where everyone lived.
- Shoreline maps begin 26,000 years ago. Before that you see today's coasts.
- Dashed lines and arrows are drawn by us. They show a direction, not a path. Only the Roman roads and the Silk Roads come from research data.
- Each language is one dot where it is spoken today or was spoken recently. The dots do not move with the date.
- We found no reliable map of religions over time, so religions are shown as places.
- Nobody wrote down the first beliefs. A grave or a carving does not prove a religion, so the text says where the meaning is a guess.
- On two timelines (first beliefs and migration), older times are squeezed so that recent events have room.

## Data credits

| Data | Licence | Changes made |
|---|---|---|
| [Scotese and Wright 2018, PaleoDEMs](https://doi.org/10.5281/zenodo.5460860) | CC BY 4.0 | Turned into height and shadow maps, resized |
| [Scotese, PALEOMAP plate model](https://zenodo.org/records/10596610) | CC BY 4.0 | Continental pieces only ([2023 selection](https://doi.org/10.5281/zenodo.24455118)), split into triangles, rotations sampled every 5 million years |
| [Blue Marble Next Generation](https://science.nasa.gov/earth/earth-observatory/collections/blue-marble/), NASA Earth Observatory, July 2004 | Free for any use, with credit | Made a little lighter, cut into pieces |
| [Müller and others 2022, v1.2.4](https://zenodo.org/records/13636799) | CC BY 4.0 | Shapes simplified and split into triangles, rotations sampled every 5 million years |
| [Merdith and others 2021, v1.2.4](https://zenodo.org/records/13635864) | CC BY 4.0 | Rotations sampled every 5 million years |
| [De Groeve and others 2022, coastline age](https://doi.org/10.21942/uva.17215094.v1) | CC BY 4.0 | Resampled to two image sizes |
| [Macrostrat](https://macrostrat.org) period dates and colours | CC BY 4.0 | None |
| [Cliopatria v0.2.2](https://zenodo.org/records/24518977) states | CC BY 4.0 | Shapes simplified to about 11 km, groupings that repeat their members left out |
| [p3k14c 2025.07](https://zenodo.org/records/16394072) dated finds | CC0 | Dates calibrated with [IntCal20](https://doi.org/10.1017/RDC.2020.41) and grouped in quarter-degree cells |
| [Glottolog 5.3](https://zenodo.org/records/24104033) languages | CC BY 4.0 | One point for each language |
| [Itiner-e](https://itiner-e.org) Roman roads | CC BY 4.0 | Main roads only, shapes simplified ([known errors](https://doi.org/10.5281/zenodo.25176411)) |
| [Silk Roads, Kovács after Williams and OWTRAD](https://zenodo.org/records/22734751) | CC BY 4.0 | Shapes simplified |
| [Natural Earth](https://www.naturalearthdata.com) countries, coasts and ice | Public domain | Coasts cut up by plate. Countries used only to colour each piece by modern continent |

The typeface is Geologica (SIL Open Font License).
