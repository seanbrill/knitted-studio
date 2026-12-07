// What this computer can run a model on: its memory, and a graphics card a model can use.
//
// It reads what FileFreak's Fred reads. Each probe has 10 seconds, and a probe that fails or
// takes longer tells us nothing rather than stopping the wizard. The parsers are kept apart
// from the probes, so each is tested on output recorded from a real machine.

import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import os from "node:os";

const GB = 1024 ** 3;

/** Run a command and give what it printed, or "" when it fails or runs past its time. */
export function probe(cmd, args, { timeoutMs = 10_000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? "" : String(out)));
  });
}

/**
 * @typedef {{ name: string, memory: number, compute: "metal" | "cuda" | "vulkan", unified: boolean }} Gpu
 * @typedef {{ os: string, arch: string, cpu: string, ram: number, gpu: Gpu | null, usable: { gpu: number, cpu: number } }} Computer
 */

/** Of a computer's memory, what a model may use: two thirds, as llm-factory runs Metal natively, and the same of RAM on the processor. A card's own memory, less what the screen keeps. */
function usableOf(ram, gpu) {
  const cpu = Math.floor((ram * 2) / 3);
  if (!gpu) return { gpu: 0, cpu };
  if (gpu.unified) return { gpu: cpu, cpu };
  return { gpu: Math.max(0, Math.floor(gpu.memory - 0.5 * GB)), cpu };
}
function computer(o) { return { ...o, usable: usableOf(o.ram, o.gpu) }; }

/** A Mac, from `sysctl -n hw.memsize`, `machdep.cpu.brand_string` and `hw.optional.arm64`. Apple silicon runs a model on Metal, sharing its memory. */
export function parseMac({ memsize, brand, arm64 }) {
  const ram = Number(String(memsize).trim()) || 0;
  const apple = String(arm64).trim() === "1";
  const cpu = String(brand).trim() || (apple ? "Apple silicon" : "Intel");
  return computer({ os: "darwin", arch: apple ? "arm64" : "x64", cpu, ram, gpu: apple ? { name: cpu, memory: ram, compute: "metal", unified: true } : null });
}

/**
 * Windows, from PowerShell's CIM (as JSON), `nvidia-smi --query-gpu=name,memory.total
 * --format=csv,noheader,nounits`, and the display adapters' registry keys (as JSON), where a
 * card's memory is HardwareInformation.qwMemorySize: WMI's AdapterRAM stops at 4 GB.
 */
export function parseWindows({ system, processor, nvidia, adapters, arch = "x64" }) {
  const j = (s) => { try { const v = JSON.parse(String(s || "null")); return Array.isArray(v) ? v : v ? [v] : []; } catch { return []; } };
  const ram = Number(j(system)[0]?.TotalPhysicalMemory) || 0;
  const cpu = String(j(processor)[0]?.Name ?? "").trim() || "Processor";
  const nv = String(nvidia || "").split(/\r?\n/).map((l) => l.split(",").map((x) => x.trim())).filter((p) => p.length >= 2 && p[0] && Number(p[1]) > 0)
    .map(([name, mib]) => ({ name, memory: Number(mib) * 1024 ** 2, compute: "cuda", unified: false }));
  const others = j(adapters).map((a) => ({ name: String(a.DriverDesc ?? "").trim(), memory: Number(a["HardwareInformation.qwMemorySize"]) || 0 }))
    .filter((a) => a.name && a.memory >= 2 * GB && !/nvidia|microsoft basic|remote/i.test(a.name))
    .map((a) => ({ ...a, compute: "vulkan", unified: false }));
  const gpu = [...nv, ...others].sort((a, b) => b.memory - a.memory)[0] ?? null;
  return computer({ os: "win32", arch, cpu, ram, gpu });
}

/** Linux, from /proc/meminfo, /proc/cpuinfo, nvidia-smi, and each card's vendor and VRAM under /sys/class/drm. */
export function parseLinux({ meminfo, cpuinfo, nvidia, drm = [], arch = "x64" }) {
  const kb = Number(/MemTotal:\s+(\d+)/.exec(String(meminfo))?.[1]) || 0;
  const cpu = /model name\s*:\s*(.+)/.exec(String(cpuinfo))?.[1]?.trim() || "Processor";
  const nv = String(nvidia || "").split(/\r?\n/).map((l) => l.split(",").map((x) => x.trim())).filter((p) => p.length >= 2 && p[0] && Number(p[1]) > 0)
    .map(([name, mib]) => ({ name, memory: Number(mib) * 1024 ** 2, compute: "cuda", unified: false }));
  const others = drm.filter((c) => c.vendor !== "0x10de" && c.vram >= 2 * GB).map((c) => ({ name: c.vendor === "0x1002" ? "AMD graphics" : c.vendor === "0x8086" ? "Intel graphics" : "Graphics card", memory: c.vram, compute: "vulkan", unified: false }));
  const gpu = [...nv, ...others].sort((a, b) => b.memory - a.memory)[0] ?? null;
  return computer({ os: "linux", arch, cpu, ram: kb * 1024, gpu });
}

/** Probe this computer. `run` and `read` stand in for the commands and files in tests. */
export async function thisComputer({ platform = process.platform, run = probe, read = (f) => readFile(f, "utf8").catch(() => ""), list = (d) => readdir(d).catch(() => []) } = {}) {
  if (platform === "darwin") {
    const [memsize, brand, arm64] = await Promise.all([run("sysctl", ["-n", "hw.memsize"]), run("sysctl", ["-n", "machdep.cpu.brand_string"]), run("sysctl", ["-n", "hw.optional.arm64"])]);
    return parseMac({ memsize: memsize || os.totalmem(), brand, arm64 });
  }
  if (platform === "win32") {
    const ps = (cmd) => run("powershell", ["-NoProfile", "-NonInteractive", "-Command", cmd]);
    const [system, processor, nvidia, adapters] = await Promise.all([
      ps("Get-CimInstance Win32_ComputerSystem | Select-Object TotalPhysicalMemory | ConvertTo-Json -Compress"),
      ps("Get-CimInstance Win32_Processor | Select-Object Name | ConvertTo-Json -Compress"),
      run("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]),
      ps("Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | Select-Object DriverDesc, HardwareInformation.qwMemorySize | ConvertTo-Json -Compress"),
    ]);
    const c = parseWindows({ system, processor, nvidia, adapters, arch: process.arch === "arm64" ? "arm64" : "x64" });
    return c.ram ? c : { ...c, ram: os.totalmem(), usable: usableOf(os.totalmem(), c.gpu) };
  }
  const cards = (await list("/sys/class/drm")).filter((n) => /^card\d+$/.test(n));
  const drm = await Promise.all(cards.map(async (n) => ({ vendor: (await read(`/sys/class/drm/${n}/device/vendor`)).trim(), vram: Number((await read(`/sys/class/drm/${n}/device/mem_info_vram_total`)).trim()) || 0 })));
  const [meminfo, cpuinfo, nvidia] = await Promise.all([read("/proc/meminfo"), read("/proc/cpuinfo"), run("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"])]);
  return parseLinux({ meminfo, cpuinfo, nvidia, drm, arch: process.arch === "arm64" ? "arm64" : "x64" });
}

const gb = (n) => `${Math.round(n / GB)} GB`;
/** What the wizard says it found, in a sentence. */
export function describeComputer(c, roomFor) {
  const where = c.os === "darwin" ? "This Mac" : c.os === "win32" ? "This PC" : "This computer";
  const room = roomFor > 0 ? ` Room for a model of about ${gb(roomFor)}.` : "";
  if (c.gpu?.unified) return `${where}: ${c.cpu}, ${gb(c.ram)}, its GPU sharing that memory.${room}`;
  if (c.gpu) return `${where}: ${c.cpu}, ${gb(c.ram)}, and ${c.gpu.name} with ${gb(c.gpu.memory)} of its own.${room}`;
  return `${where}: ${c.cpu}, ${gb(c.ram)}. No graphics card a model can use: models run on the processor, more slowly.${room}`;
}
