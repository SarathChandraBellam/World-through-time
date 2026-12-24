# World Through Time

An interactive globe for exploring how the Earth, and later its people, changed over time. It is built one topic at a time. [STATUS.md](STATUS.md) shows what is done and what is next.

This is a personal, non-commercial project. No geologist, historian or community representative has reviewed it.

## What works now: Geological evolution

| Section | What you can do |
|---|---|
| Pangaea | Watch the supercontinent form and split, from 340 million years ago to today |
| Gondwana | Follow the southern continents from 600 million years ago |
| India's journey | Track India from the far south to Asia, with its latitude in two models and its speed |
| Coastlines | Watch the sea rise over the last 26,000 years and cut six land bridges |

Every event shows its date, how sure we are and why, and an exact quote with a link to the source.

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
| `src/content/geology.json` | Events, quotes, sources, sections, map labels and geological periods |
| `src/content/topics.json` | Topic list and progress, used by the app and by STATUS.md |
| `src/globe.ts` | Draws the globe with three.js. Plates turn on the graphics card |
| `src/plates.ts` | Reads the plate files and does the rotation maths |
| `public/data/` | Map data made by `tools/build_geology.py` |
| `tools/build_geology.py` | Rebuilds the map data from the original downloads. Links are at the top of the file |

The tests compare plate positions with the [GPlates web service](https://gws.gplates.org) at five dates in both models. They match to within 0.5 degrees.

## Rules for content

- Every claim needs a source, an exact quote, a confidence level and the reason for it.
- If sources disagree, show the disagreement. Don't pick a winner.
- Mark our own calculations as ours.
- If nothing reliable exists, say so. Don't fill the gap.

## Known limits

- Deep-time land shapes are **today's outlines** moved with the plates. Real shorelines and mountains were different.
- Before about 320 million years ago, positions are much less certain.
- The two plate models come from related research. They mostly differ in where the continents sat on the globe, not in how they sat next to each other.
- The coastline map moves in 500-year steps with cells a few kilometres wide, and does not show ice sheets.

## Data credits

| Data | Licence | Changes made |
|---|---|---|
| [Müller and others 2022, v1.2.4](https://zenodo.org/records/13636799) | CC BY 4.0 | Shapes simplified and split into triangles, rotations sampled every 5 million years |
| [Merdith and others 2021, v1.2.4](https://zenodo.org/records/13635864) | CC BY 4.0 | Rotations sampled every 5 million years |
| [De Groeve and others 2022, coastline age](https://doi.org/10.21942/uva.17215094.v1) | CC BY 4.0 | Resampled to two image sizes |
| [Macrostrat](https://macrostrat.org) period dates and colours | CC BY 4.0 | None |
| [Natural Earth](https://www.naturalearthdata.com) countries | Public domain | Used only to colour each piece by modern continent |

The typeface is Geologica (SIL Open Font License).
