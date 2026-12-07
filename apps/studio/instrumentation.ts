// Runs once when the studio's server starts. The scheduler that posts to social accounts at
// their time starts here, and the automations' scheduler, and a model on this computer left running by a crash is stopped. In the desktop app it is also where the browser knitting draws
// with starts downloading, if this computer does not have it yet, so it is there by the
// time anyone knits (packages/engine/src/renderer.mjs).

export async function register() {
  // The middleware runs on the edge runtime, which has no engine; this check is decided at build time.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Posts go out at their time while the studio runs (packages/social/src/publish.mjs).
    try {
      const [{ startScheduler }, { getStore }] = await Promise.all([import("@knitted/social"), import("@knitted/core/node")]);
      startScheduler(getStore());
    } catch (e) { console.error("The social scheduler did not start:", (e as Error).message); }
    // A model on this computer that a crash left running is stopped, and its downloads carry on.
    try {
      const [{ bootLocal }, { getStore }] = await Promise.all([import("./lib/local"), import("@knitted/core/node")]);
      bootLocal(getStore()).catch((e) => console.error("Models on this computer:", (e as Error).message));
    } catch (e) { console.error("Models on this computer:", (e as Error).message); }
    // Automations run when they are due, one at a time, while the studio runs (packages/agent/src/automations.mjs).
    try {
      const [{ startAutomations }, { getStore }, { automationDeps }] = await Promise.all([import("@knitted/agent"), import("@knitted/core/node"), import("./lib/automations")]);
      startAutomations(getStore(), automationDeps());
    } catch (e) { console.error("Automations did not start:", (e as Error).message); }
    if (!process.env.KNITTED_DESKTOP) return;
    const { ensureBrowser } = await import("@knitted/engine");
    // Not awaited: the window opens while it downloads. A failure is kept for Settings and the Knit dialog to show.
    ensureBrowser().catch(() => {});
  }
}
