// One change driver, as its own process. Started by drivers.mjs, which gives it a --token so the
// process can be told from any other, and stopped by SIGTERM.
//
//   node test/perf/driver-run.mjs <driver> --token=<t> [--url=<studio>] [--frame=<id>] [--seconds=N]

import { api, args, fail, requireFixtureHome, sleep } from "./lib.mjs";

const { flags, rest } = args();
const name = rest[0];
const { fixture } = requireFixtureHome();
const url = flags.url;
let stopping = false;
const stopped = new Promise((done) => { for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { stopping = true; done(); }); });
const until = flags.seconds ? Date.now() + Number(flags.seconds) * 1000 : Infinity;
const alive = () => !stopping && Date.now() < until;

/** Runs `step` every `ms` until stopped; a step that fails is said and tried again, not the end of the driver. */
async function every(ms, step) {
  let n = 0;
  while (alive()) {
    const t = Date.now();
    try { await step(n++); } catch (e) { console.error(`${new Date().toISOString()} ${e instanceof Error ? e.message : e}`); }
    await Promise.race([sleep(Math.max(0, ms - (Date.now() - t))), stopped]);
  }
}

const drivers = {
  // Changes one code frame's code by a byte or so each time, as a person typing (or a model editing) would.
  async "code-patch"() {
    const j = api(url);
    const id = flags.frame || fixture.codeFrames[0];
    const { html, css } = (await j("GET", `/api/designs/${fixture.designId}/frames?ids=${id}`))[id];
    await every(2000, async (n) => {
      const mark = `<!-- perf ${n} -->`;
      await j("PATCH", `/api/designs/${fixture.designId}`, { ops: [{ op: "setFrame", frameId: id, html: `${html}\n${mark}`, css }] });
    });
  },
  // Writes that have nothing to do with the sheet: each one is a change the whole studio hears of.
  async "library-writes"() {
    const j = api(url);
    await every(400, (n) => j("PATCH", `/api/projects/${fixture.scratchProjectId}`, { description: `perf write ${n}` }));
  },
  // A short knit of the motion pattern as a video. The engine draws it in its browser and ffmpeg makes the file.
  async "video-knit"() {
    const j = api(url);
    let job = null;
    try {
      while (alive()) {
        const started = await j("POST", `/api/patterns/${fixture.patternId}/knit`, { params: { format: "mp4", fps: 30, scale: 1, reuse: false } });
        job = started.id ?? started.jobId ?? started.job?.id;
        if (!job) throw new Error(`The knit did not say its job: ${JSON.stringify(started).slice(0, 200)}`);
        while (alive()) {
          const state = await j("GET", `/api/jobs/${job}`);
          if (state.finishedAt) { console.log(`${new Date().toISOString()} knit ${state.status}`); job = null; break; }
          await Promise.race([sleep(500), stopped]);
        }
      }
    } finally {
      // Stopped in the middle of a knit: that knit is cancelled, the one this driver started.
      if (job && url) await j("DELETE", `/api/jobs/${job}`).catch(() => {});
    }
  },
  // A call that says it is running, on one frame, from the same door a model's call comes in by.
  async "agent-call"() {
    const { getStore, agentBegin, agentEnd } = await import("@knitted/core/node");
    const store = getStore();
    const frame = flags.frame || fixture.pageFrames[0];
    const id = agentBegin(store, { client: "Perf model", tool: "edit_frame", summary: `Editing ${frame} on Perf sheet`, edits: true, where: { projectId: fixture.projectId, designId: fixture.designId, frameIds: [frame] }, session: `perf.${process.pid}` });
    console.log(`${new Date().toISOString()} call ${id} running on ${frame}`);
    try { while (alive()) await Promise.race([sleep(1000), stopped]); } finally {
      agentEnd(store, id, { state: "done", note: "Stopped by the perf driver." });
      console.log(`${new Date().toISOString()} call ${id} ended`);
    }
  },
};

if (!drivers[name]) fail(`No driver "${name}".`);
if (!url && name !== "agent-call") fail(`${name} needs --url=<studio>.`);
await drivers[name]();
process.exit(0);
