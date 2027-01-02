# Perf fixture

A large, realistic sheet in a throwaway library, and the switches to open it cold, warm or under change. Scripts only: none of it changes the app.

It is made through the studio's own API (the same calls a window or a model sends, started by `test/e2e/harness.mjs`), from a seed, so every run gets the same sheet.

## Safety

- The library is always a new folder under the system temp dir. Every script calls `assertSafeHome` (`lib.mjs`): it fails when `KNITTED_HOME` is unset, or is, is inside, or holds `~/.knitted-studio` or the desktop app's userData folder (`knitted-studio` under `~/.config`, `~/Library/Application Support` or `%APPDATA%`).
- Scripts other than the build also need `perf-fixture.json` in the library, so they refuse any library this folder did not make.
- The studio runs with `ANTHROPIC_API_KEY=sk-test-not-real`, `KNITTED_ANTHROPIC_URL=http://127.0.0.1:9` (nothing answers) and its secrets in the library's own `test-secrets` folder: no Keychain, no Anthropic. No local model is started.
- Each script stops only the processes it started, by pid, after checking the pid still has its own command line. Ports are tried, never assumed free.

## Build

```sh
node test/perf/build-fixture.mjs [--seed=1] [--prod]
```

It takes a couple of minutes (20 photos of 3,000 to 4,000 px are made with sharp), then prints the library's path and what is in it, and the fingerprint:

```
KNITTED_HOME=/tmp/knitted-perf-AbC123
tabs 3 / sections 20 / frames 200 / layeredPages 86 / phoneVersions 42 / codeFrames 62 / pieces 10 / yarn 23 / labels 60 / comments 30 / versions 50 / codeBytes ...
fingerprint ...
```

`--prod` builds through the built app (`npm run build:app` first). Two runs with the same seed give the same frame ids, sizes and code byte totals, and the same fingerprint (a hash of every frame's id, width, height, code length and kind, the code bytes and the photos' sizes). The library's own ids (project, sheet, Yarn) are new each run.

What is in it:

| | |
|---|---|
| Sheet | 3 tabs, 20 sections: 5 in a column, 7 placed freely (`placeSection`), 8 wrapped into rows (a section width) |
| Frames | 200: 86 layered pages (1440 wide, built from the starter blocks header, hero, then 3 to 5 of features, testimonials, pricing, FAQ, cards, steps and more, and footer), 42 phone versions (`addVersion`, about half of the pages), 62 code frames, 10 pieces |
| Code frames | 10 to 148 KB of HTML and 5 to 40 KB of CSS each, using Yarn photos as `yarn:<id>` |
| Pieces | a pattern with motion (2 s, fade in and pulse on the headline), a part, 7 Yarn photos, 1 video |
| Yarn | 20 photos (gradients plus noise, 3,000 to 4,000 px, 1 to 3 MB), 2 uploaded fonts, 1 video; the photos are used by code frames and by layers |
| Labels, comments | 60 labels (titles, notes, statuses, callouts; on frames, on sections, free on a tab), 30 pinned comments, 11 resolved |
| Undo | 50 kept versions (the sheet takes about 100 changes; Undo keeps the last 50) |

The arithmetic of 200 frames, about 110 pages, about half with a phone version and about 60 code frames does not close on its own (the phone versions are frames too), so the shape is in `SHAPE` at the top of `build-fixture.mjs`: change it there. Page heights (about 3,000 to 7,000 px) come out of the blocks; `states.mjs warm-server` prints what they measured.

The library's `perf-fixture.json` says what was made (ids of the sheet, frames, Yarn, pattern, the counts and the fingerprint).

## Serve

```sh
export KNITTED_HOME=/tmp/knitted-perf-AbC123
node test/perf/serve.mjs start [--prod] [--port=N]    # stays in the foreground; Ctrl-C stops it
node test/perf/serve.mjs stop                         # from another shell
```

The address goes in `perf-server.json`. It asks for the port it used last, so a browser's HTTP cache (kept by address) survives a restart. Timings should come from `--prod`.

## The three states

```sh
node test/perf/states.mjs cold            # no studio running
node test/perf/states.mjs warm-server
node test/perf/states.mjs warm-browser
node test/perf/states.mjs open            # opens the sheet and says how it went
node test/perf/states.mjs status
```

| State | What it means | How it is made |
|---|---|---|
| cold | No pictures on disk, no kept heights. The library as the build left it. | Deletes `cache/sheets`, the Yarn `large`, `tile` and `top` pictures, and the rows of `design_sizes`; removes the browser profile. Refuses to run while a studio is up. |
| warm server | The pictures and heights are on the server's disk. | Measures every frame (`POST /designs/:id/measure`), draws every frame's picture (`/frames/:fid/thumb`) and makes every Yarn picture. Uses the studio `serve.mjs` runs, or `--url`, or starts one. |
| warm browser | The server is warm and the browser's HTTP cache holds what it sent. | warm server, then a Chromium profile of the library's own (`perf-browser-profile`) opens the sheet and scrolls across it once. `open` opens it again in that profile, and prints its time, the requests made, how many came from the cache and the bytes over the network. |

The browser's cache is kept by address: warm the browser and `open` against the same running `serve.mjs` (states.mjs starts a studio of its own, on a new port, when none runs, and then `open` finds nothing cached). The dev server sends pictures with no long cache headers; cache hits show against `serve.mjs start --prod`.

## Change drivers

```sh
node test/perf/drivers.mjs start <driver> [--url=<studio>] [--frame=<id>] [--seconds=N]
node test/perf/drivers.mjs stop  <driver|all>
node test/perf/drivers.mjs list
```

| Driver | What it does |
|---|---|
| `code-patch` | A `PATCH /api/designs/:id` that sets one code frame's code, every 2 s (`--frame`, else the first code frame). |
| `library-writes` | An unrelated write every 400 ms: a scratch project's description. Each is a change the whole studio hears of. |
| `video-knit` | A short video knit (`mp4`, 30 fps) of the fixture's motion pattern, one after another, with the engine's own browser and the `ffmpeg` on the PATH. No model. Stopped in the middle, it cancels the knit it started. |
| `agent-call` | Marks a frame with a model call that is running (`--frame`, else the first page), from the same place a model's call is recorded, until stopped. |

A driver is a process of its own. `start` records its pid and a token in `perf-drivers/<driver>.json` and its output in `perf-drivers/<driver>.log`; `stop` signals that pid only while its command line still carries the token, so it cannot stop anything else. `--url` defaults to the studio `serve.mjs` is running.

## Checks

`npm test` runs `test/perf-guard.test.mjs`: the home check, and the same seed giving the same code.
