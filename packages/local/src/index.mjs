// Models on this computer: what it can run, which models fit, downloading them, and running one.
export { describeComputer, parseLinux, parseMac, parseWindows, probe, thisComputer } from "./hardware.mjs";
export { GOOD_CONTEXT, MIN_CONTEXT, USES, fitModel, needAt, pickModels, roomFor } from "./fit.mjs";
export { CATALOGUE_URL, CatalogueSchema, FAMILIES, bundledCatalogue, checkCatalogue, getCatalogue, runtimeFor } from "./catalogue.mjs";
export { DownloadError, downloadFile, downloadFrom, freeSpace, sha256Of } from "./download.mjs";
export { RuntimeError, anyRuntime, createRuntime, ensureRuntime, freePort, hasRuntime, isRunning, serverArgs } from "./runtime.mjs";
export { describeSpeed, measureSpeed } from "./speed.mjs";
export { fileFor, filesOf, installModel, installedModels, pathsFor, removeModel } from "./library.mjs";
