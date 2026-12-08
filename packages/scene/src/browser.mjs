// The runtime as the page loads it: every `.kn-scene` on the page is mounted, and the pattern's
// stage (packages/render pure.mjs) seeks and waits for them through window.__scenes.
import { mount, mountAll } from "./runtime.mjs";

window.__knittedScene = { mount, mountAll };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => mountAll(), { once: true });
else mountAll();
