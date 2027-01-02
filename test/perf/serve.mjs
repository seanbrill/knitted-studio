// Runs a studio on the fixture library until stopped.
//
//   KNITTED_HOME=<fixture> node test/perf/serve.mjs start [--prod] [--port=N]   (stays in the foreground)
//   KNITTED_HOME=<fixture> node test/perf/serve.mjs stop                        (from another shell)
//
// --prod runs the built app (npm run build:app first), which is what timings should come from.
// The address goes in <library>/perf-server.json for states.mjs and drivers.mjs to find.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SERVER_FILE, args, fail, requireFixtureHome, serve, stopRecorded } from "./lib.mjs";

const { flags, rest } = args();
const { home } = requireFixtureHome();
const command = rest[0];
const SELF = "test/perf/serve.mjs";

if (command === "start") {
  const studio = await serve(home, { prod: !!flags.prod, port: flags.port });
  console.log(`studio on ${studio.url} (library ${home}); stop it with Ctrl-C or: node ${SELF} stop`);
  const done = () => { studio.stop(); process.exit(0); };
  process.on("SIGINT", done);
  process.on("SIGTERM", done);
  process.on("exit", () => studio.stop());
  setInterval(() => {}, 1 << 30);
} else if (command === "stop") {
  let rec;
  try { rec = JSON.parse(readFileSync(join(home, SERVER_FILE), "utf8")); } catch { console.log("no studio recorded for this library"); process.exit(0); }
  console.log(await stopRecorded(rec.owner, SELF));
} else fail(`Usage: KNITTED_HOME=<fixture> node ${SELF} start|stop`);
