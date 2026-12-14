/**
 * Stops the test browsers and deletes their temporary profiles.
 *
 * Chromium starts child processes of its own, so killing the process the tests spawned is not
 * enough: the renderer and GPU children stay alive and hold the profile folder open. Every browser
 * and profile the tests start is therefore registered here, and the whole tree is stopped on the
 * normal cleanup and again when the process exits — after a failed check, Ctrl+C or any thrown
 * error. Without this a day of test runs left dozens of Chromium processes and profile folders in
 * the temp folder.
 */
import { rmSync } from "node:fs";

const isWindows = process.platform === "win32";

/** Running browsers, by their process id, with the profile folder each one uses. */
const browsers = new Map<number, string>();
/** Every folder that must be deleted when the process ends. */
const folders = new Set<string>();
let guarded = false;

/** Stops a process and every child it started. */
export function killProcessTree(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    if (isWindows) {
      Bun.spawnSync(["taskkill", "/PID", String(pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" });
    } else {
      process.kill(pid, "SIGKILL");
    }
  } catch {
    // Already gone is the normal case.
  }
}

/**
 * Stops every Chromium whose command line names this profile folder. This is the only handle the
 * Playwright-based tests have: their context does not expose the browser's process id.
 */
export function killBrowsersUsing(folder: string): void {
  if (!folder) return;
  try {
    if (isWindows) {
      const pattern = folder.replace(/'/g, "''");
      Bun.spawnSync([
        "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
        `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | ` +
        `Where-Object { $_.CommandLine -like '*${pattern}*' } | ` +
        `ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
      ], { stdout: "ignore", stderr: "ignore" });
    } else {
      Bun.spawnSync(["pkill", "-f", folder], { stdout: "ignore", stderr: "ignore" });
    }
  } catch {
    // A missing process, a missing tool or a denied call is not an error here.
  }
}

/** Deletes a folder now, retrying briefly because Windows releases profile files late. */
export function removeFolderNow(folder: string): void {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      rmSync(folder, { recursive: true, force: true });
      return;
    } catch {
      Bun.sleepSync(100);
    }
  }
}

function sweep(): void {
  for (const [pid, folder] of browsers) {
    killProcessTree(pid);
    removeFolderNow(folder);
  }
  browsers.clear();
  for (const folder of folders) {
    killBrowsersUsing(folder);
    removeFolderNow(folder);
  }
  folders.clear();
}

/** Installs the exit, Ctrl+C and stop guards once. */
function guard(): void {
  if (guarded) return;
  guarded = true;
  process.on("exit", sweep);
  process.on("SIGINT", () => {
    sweep();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    sweep();
    process.exit(143);
  });
}

/** Registers a browser and its profile folder. The returned function forgets them after a clean stop. */
export function registerBrowser(pid: number, folder: string): () => void {
  guard();
  if (Number.isInteger(pid) && pid > 0) browsers.set(pid, folder);
  folders.add(folder);
  return () => {
    browsers.delete(pid);
    folders.delete(folder);
  };
}

/** Registers a folder to delete on exit, for a browser the caller stops itself. */
export function registerFolder(folder: string): () => void {
  guard();
  folders.add(folder);
  return () => folders.delete(folder);
}
