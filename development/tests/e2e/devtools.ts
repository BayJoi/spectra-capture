import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CdpTransport } from "../../../src/capture/debugger-session";
import { killProcessTree, registerBrowser } from "../browser-cleanup";

/** A throwaway browser profile in the system temp folder, never in the project. */
export function tempProfile(name: string): string {
  return join(tmpdir(), `spectra-e2e-${name}-${process.pid}`);
}

/**
 * Deletes a profile after its browser has stopped. Windows keeps a handle on a few profile files for
 * a moment after the browser exits, and `rm`'s own retries do not cover that error, so a failed
 * delete is tried again for 3 s and then left alone: it is only temp data.
 */
export async function clearProfile(dir: string): Promise<void> {
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch {
      await Bun.sleep(200);
    }
  }
}

/** Minimal DevTools websocket client. It is only used by the real-browser tests. */
export class CdpSocket {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  private constructor(private readonly ws: WebSocket) {
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } };
      const waiter = message.id === undefined ? undefined : this.pending.get(message.id);
      if (!waiter || message.id === undefined) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    };
  }

  static open(url: string): Promise<CdpSocket> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.onopen = () => resolve(new CdpSocket(ws));
      ws.onerror = () => reject(new Error("could not open the DevTools websocket"));
    });
  }

  send<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.ws.close();
  }
}

/**
 * The production CdpTransport, backed by a real browser page. Each attach opens a DevTools
 * session to that page, like chrome.debugger does, and each detach closes it.
 */
export class DevToolsTransport implements CdpTransport {
  attachCount = 0;
  detachCount = 0;
  private readonly sockets = new Map<number, CdpSocket>();

  constructor(private readonly pageUrls: Map<number, string>) {}

  async attach(tabId: number, _protocolVersion?: string): Promise<void> {
    const url = this.pageUrls.get(tabId);
    if (!url) throw new Error("no page for this tab");
    this.sockets.set(tabId, await CdpSocket.open(url));
    this.attachCount += 1;
  }

  async detach(tabId: number): Promise<void> {
    this.sockets.get(tabId)?.close();
    this.sockets.delete(tabId);
    this.detachCount += 1;
  }

  async send<T>(tabId: number, method: string, params?: Record<string, unknown>): Promise<T> {
    const socket = this.sockets.get(tabId);
    if (!socket) throw new Error("not attached");
    return socket.send<T>(method, params);
  }

  async listTargets(): Promise<Array<{ tabId?: number; attached: boolean }>> {
    return [];
  }

  onDetach(_listener: (tabId: number, reason: string) => void): () => void {
    return () => undefined;
  }
}

/**
 * Serves a folder (the built extension or the fixtures) over http on a free port, so a page can be
 * driven in a plain browser. `/` serves `entry`, and any other missing path answers 404.
 */
export function serveFolder(dir: string, entry = "/popup.html"): { port: number; stop(): void } {
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path.includes("..")) return new Response("not found", { status: 404 });
      const file = Bun.file(join(dir, path === "/" ? entry : path));
      return (await file.exists()) ? new Response(file) : new Response("not found", { status: 404 });
    },
  });
  return { port: server.port ?? 0, stop: () => server.stop() };
}

/**
 * Stands in for the Chrome APIs a popup page uses: storage, runtime messaging and tabs. The tests
 * read `window.__sent` to see what a click would have asked the worker to do.
 */
export function popupStub(prefs: unknown): string {
  return `(() => {
  window.__sent = [];
  const make = (data) => ({
    async get(key) { const out = {}; for (const k of Array.isArray(key) ? key : [key]) if (data[k] !== undefined) out[k] = data[k]; return out; },
    async set(items) { Object.assign(data, items); },
  });
  window.chrome = {
    storage: { local: make({ prefs: ${JSON.stringify(prefs)} }), session: make({}), onChanged: { addListener() {} } },
    runtime: { onMessage: { addListener() {} }, sendMessage: async (message) => { window.__sent.push(message); return { ok: true, jobId: "test" }; }, getURL: (p) => p },
    tabs: {
      create() {},
      query: async () => [{ id: 1, url: "https://example.com/" }],
      getZoom: async () => 1,
      setZoom: async () => undefined,
    },
  };
})();`;
}

export interface Check { name: string; pass: boolean; detail: string }

/**
 * A pass/fail list for the real-browser tests, so each one reports the same way: one line per check,
 * then how many of them passed.
 */
export function createChecks(): { checks: Check[]; check(name: string, pass: boolean, detail?: string): void } {
  const checks: Check[] = [];
  return {
    checks,
    check(name, pass, detail = "") {
      checks.push({ name, pass, detail });
    },
  };
}

/**
 * Starts a headless browser with DevTools enabled, and waits until it answers. GPU rasterisation is
 * off by default, which is the worst case for a stitched capture; pass `{ gpu: true }` to measure
 * the hardware path and to let the texture-cap probe answer with the real value.
 */
export async function launchBrowser(
  binary: string,
  port: number,
  profileDir: string,
  extraArgs: string[] = [],
  options: { gpu?: boolean } = {},
): Promise<{ stop(): void; browser: CdpSocket }> {
  const proc = Bun.spawn(
    [binary, "--headless=new", "--no-sandbox", ...(options.gpu ? [] : ["--disable-gpu"]),
      "--disable-dev-shm-usage", "--no-first-run",
      `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, ...extraArgs, "about:blank"],
    { stdout: "ignore", stderr: "ignore" },
  );
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const info = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
      const socket = await CdpSocket.open(info.webSocketDebuggerUrl);
      // The tree is stopped, not just the first process: Chromium's renderer and GPU children
      // outlive a plain kill and keep the profile folder locked.
      const forget = registerBrowser(proc.pid, profileDir);
      let stopped = false;
      return {
        browser: socket,
        stop: () => {
          if (stopped) return;
          stopped = true;
          try { socket.close(); } catch { /* already closed */ }
          forget();
          killProcessTree(proc.pid);
        },
      };
    } catch {
      await Bun.sleep(200);
    }
  }
  killProcessTree(proc.pid);
  throw new Error("the browser did not start in time");
}

/**
 * The start of every raw-CDP page test: start the browser, open one page, attach to it, and get a
 * sender bound to that page.
 */
export async function openBrowserPage(
  binary: string,
  port: number,
  profile: string,
): Promise<{
  browser: Awaited<ReturnType<typeof launchBrowser>>;
  transport: DevToolsTransport;
  send<T>(method: string, params?: Record<string, unknown>): Promise<T>;
}> {
  const browser = await launchBrowser(binary, port, profile);
  const transport = new DevToolsTransport(new Map([[1, await openPage(browser.browser, port)]]));
  await transport.attach(1);
  return {
    browser,
    transport,
    send: <T>(method: string, params: Record<string, unknown> = {}) => transport.send<T>(1, method, params),
  };
}

/** Opens a blank page and returns the DevTools websocket URL of that page. */
export async function openPage(browser: CdpSocket, port: number): Promise<string> {
  const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
  const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>;
  const page = pages.find((p) => p.id === targetId);
  if (!page) throw new Error("the new page was not found");
  return page.webSocketDebuggerUrl;
}
