/**
 * Reads local RAM and CPU values for the capture limits, with safe fallbacks.
 *
 * RAM comes from `chrome.system.memory` when the extension permission is present, then
 * `navigator.deviceMemory`, then 8 GB. CPU threads come from `chrome.system.cpu`, then
 * `navigator.hardwareConcurrency`, then 4. The GPU texture cap is probed in the captured page
 * by the capture backend, because a service worker has no DOM. Nothing here is sent over the
 * network.
 */
import { DEFAULT_MAX_SIDE, capsForDevice, type Caps } from "./caps";

const MAX_MEMORY_GB = 4096;
const MAX_CPU_THREADS = 1024;

export interface SystemApi {
  memory?: { getInfo?: () => Promise<{ capacity?: unknown }> };
  cpu?: { getInfo?: () => Promise<{ numOfProcessors?: unknown }> };
}

/** A believable positive RAM size in GB, or null. */
export function sanitizeMemoryGb(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > MAX_MEMORY_GB) return null;
  return Math.round(value * 10) / 10;
}

/** A believable logical CPU count, or null. */
export function sanitizeCpuThreads(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const threads = Math.floor(value);
  if (threads < 1 || threads > MAX_CPU_THREADS) return null;
  return threads;
}

function systemApi(): SystemApi | undefined {
  if (typeof chrome === "undefined") return undefined;
  return (chrome as unknown as { system?: SystemApi }).system;
}

async function systemMemoryGb(): Promise<number | null> {
  try {
    const getInfo = systemApi()?.memory?.getInfo;
    if (typeof getInfo !== "function") return null;
    const info = await getInfo();
    const capacity = info?.capacity;
    if (typeof capacity !== "number" || !Number.isFinite(capacity) || capacity <= 0) return null;
    return sanitizeMemoryGb(capacity / (1024 ** 3));
  } catch {
    return null;
  }
}

function navigatorMemoryGb(): number | null {
  if (typeof navigator === "undefined") return null;
  const value = (navigator as Navigator & { deviceMemory?: unknown }).deviceMemory;
  return sanitizeMemoryGb(value);
}

async function systemCpuThreads(): Promise<number | null> {
  try {
    const getInfo = systemApi()?.cpu?.getInfo;
    if (typeof getInfo !== "function") return null;
    const info = await getInfo();
    return sanitizeCpuThreads(info?.numOfProcessors);
  } catch {
    return null;
  }
}

function navigatorCpuThreads(): number | null {
  if (typeof navigator === "undefined") return null;
  return sanitizeCpuThreads(navigator.hardwareConcurrency);
}

/** Total RAM in GB: exact system total, then the browser estimate, then 8 GB. */
export async function detectMemoryGb(): Promise<number> {
  return (await systemMemoryGb()) ?? navigatorMemoryGb() ?? 8;
}

/** Logical CPU count: system total, then browser count, then 4. */
export async function detectCpuThreads(): Promise<number> {
  return (await systemCpuThreads()) ?? navigatorCpuThreads() ?? 4;
}

/** Capture caps for the service worker. The GPU side is replaced by the page probe on capture. */
export async function detectCaps(): Promise<Caps> {
  const [memoryGb, cpuThreads] = await Promise.all([detectMemoryGb(), detectCpuThreads()]);
  return capsForDevice(memoryGb, DEFAULT_MAX_SIDE, cpuThreads);
}
