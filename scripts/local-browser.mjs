import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

export const defaultChrome = process.env.CHROME_BIN ?? (process.platform === "darwin"
  ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "chromium");

export async function pollLocal(label, condition, maxMs = 12_000) {
  const end = Date.now() + maxMs;
  do {
    const value = await condition();
    if (value) return value;
    await wait(35);
  } while (Date.now() < end);
  throw new Error(`Timed out verifying ${label}`);
}

export async function openLocalBrowser({ origin, chrome = defaultChrome, inspectRequests = false }) {
  origin = new URL(origin);
  if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" || !origin.port) throw new Error("Use an explicit loopback Lab origin");
  const profile = await mkdtemp(join(tmpdir(), "lab-browser-"));
  const child = spawn(chrome, ["--headless", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--disable-component-update", "--disable-sync", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
    "--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=127.0.0.1",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank"], { stdio: "ignore" });
  let launchError, socket;
  child.on("error", error => { launchError = error; });
  const exited = new Promise(resolve => child.once("close", resolve));
  async function close() {
    socket?.close();
    child.kill();
    const force = setTimeout(() => child.kill("SIGKILL"), 3000);
    try { await exited; }
    finally { clearTimeout(force); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  }
  try {
    const port = await pollLocal("isolated Chrome", async () => {
      if (launchError) throw launchError;
      if (child.exitCode !== null) throw new Error("Isolated Chrome exited before startup");
      try { return (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    });
    if (!/^\d+$/.test(port)) throw new Error("Invalid browser debugging port");
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
    const target = new URL(targets.find(t => t.type === "page").webSocketDebuggerUrl);
    if (target.hostname !== "127.0.0.1" || target.port !== port || target.protocol !== "ws:") throw new Error("Invalid local browser target");
    socket = new WebSocket(target);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Local browser socket timed out")), 5000);
      socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener("error", error => { clearTimeout(timer); reject(error); }, { once: true });
    });
    let serial = 0;
    const pending = new Map(), exceptions = [], errors = [], requests = new Set(), denied = [];
    const allowed = value => {
      const url = new URL(value);
      return url.origin === origin.origin || ["data:", "about:"].includes(url.protocol) || url.protocol === "blob:" && url.origin === origin.origin;
    };
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) {
        const task = pending.get(message.id);
        if (task) (message.error ? task.reject(new Error(message.error.message)) : task.resolve(message.result));
      } else if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
      else if (message.method === "Network.requestWillBeSent") requests.add(message.params.request.url);
      else if (message.method === "Log.entryAdded" && message.params.entry.level === "error") errors.push(message.params.entry.text);
      else if (message.method === "Fetch.requestPaused") {
        const { request, requestId } = message.params;
        if (!allowed(request.url)) {
          denied.push(new URL(request.url).origin);
          void command("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => denied.push("request-interceptor-failed"));
        } else {
          // StrictMode can cancel an allowed request before CDP resumes it.
          void command("Fetch.continueRequest", { requestId }).catch(() => undefined);
        }
      }
    });
    async function command(method, params = {}) {
      const id = ++serial;
      let timer;
      const task = new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        timer = setTimeout(() => reject(new Error(`Chrome command timed out: ${method}`)), 15_000);
      });
      try { socket.send(JSON.stringify({ id, method, params })); return await task; }
      finally { clearTimeout(timer); pending.delete(id); }
    }
    async function page(expression, ...args) {
      const result = await command("Runtime.evaluate", { expression: typeof expression === "string" ? expression : `(${expression})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    }
    await command("Runtime.enable"); await command("Log.enable"); await command("Network.enable");
    if (inspectRequests) await command("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    const violations = () => [...new Set([...denied, ...[...requests].filter(value => !allowed(value)).map(value => new URL(value).origin)])];
    const offline = () => violations().length === 0;
    return { command, page, close, exceptions, errors, offline, violations };
  } catch (error) { await close(); throw error; }
}
