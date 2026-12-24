import { randomUUID } from "node:crypto";
import type { Info, Request, Answer, CallExtra, ExtraResult, Extra, Task } from "./contract.ts";
import { enabled, eligible, route, extraEnabled } from "./routing.ts";
import { publicUrl } from "./services.ts";
import { extraCommands } from "./shared.ts";

const base = "https://chatgpt.com/backend-api/codex";
export type Login = { token: string; baseUrl: string; models: readonly string[]; chatModel?: string; check?: () => void };
export type SignIn = (connection: string) => Promise<Login>;
type Row = Record<string, unknown>;
const object = (o: unknown): o is Row => !!o && typeof o === "object" && !Array.isArray(o);
const str = (v: unknown) => (typeof v === "string" ? v : "");
export function pickModel(catalog: unknown, pin: string, chatModel?: string) {
  if (!object(catalog) || !Array.isArray(catalog.models)) throw Error("Invalid Codex model catalog.");
  const rows = catalog.models.filter(
    (m): m is Row =>
      object(m) &&
      typeof m.slug === "string" &&
      m.slug.length > 0 &&
      (!m.visibility || m.visibility === "list") &&
      m.disabled !== true,
  );
  const selected = pin || chatModel;
  if (selected) {
    if (!rows.some((m) => m.slug === selected))
      throw Error((pin ? "Pinned" : "Current chat's") + " Codex model " + selected + " is unavailable. Choose a search model.");
    return selected;
  }
  const flagged = rows.filter((m) => m.is_default === true);
  if (flagged.length > 1) throw Error("Multiple Codex defaults. Pin a search model.");
  if (flagged.length === 1) return String(flagged[0].slug);
  // Codex ranks visible models by increasing priority. Never guess from a model name.
  const ranked = rows
    .filter((m) => typeof m.priority === "number")
    .sort((a, b) => Number(a.priority) - Number(b.priority));
  if (!ranked.length || ranked[0].priority === ranked[1]?.priority)
    throw Error("No unique Codex default. Pin a search model.");
  return String(ranked[0].slug);
}
export function checkOrigin(url: string) {
  if (!/^https:\/\/chatgpt\.com\/backend-api(?:\/codex(?:\/responses)?)?\/?$/.test(url))
    throw Error("Codex search requires the official ChatGPT connection.");
}
function headers(auth: Login) {
  checkOrigin(auth.baseUrl);
  let account: unknown;
  try {
    account = JSON.parse(Buffer.from(auth.token.split(".")[1], "base64url").toString("utf8"))[
      "https://api.openai.com/auth"
    ].chatgpt_account_id;
  } catch {
    throw Error("Invalid Codex sign-in. Sign in again in Pi.");
  }
  if (
    typeof account !== "string" ||
    !/^[-\w.]{1,200}$/.test(account) ||
    !/^[A-Za-z0-9._-]+$/.test(auth.token)
  )
    throw Error("Invalid Codex account.");
  return {
    authorization: "Bearer " + auth.token,
    "chatgpt-account-id": account,
    accept: "application/json",
    "content-type": "application/json",
  };
}
const fields = {
  click: { ref_id: "string", id: "integer" },
  screenshot: { ref_id: "string", pageno: "integer" },
  literature_search_query: { q: "string" },
  weather: { location: "string" },
  finance: { ticker: "string", type: "string" },
  sports: { league: "string", tool: "string" },
  time: { utc_offset: "string" },
} as const;
const desc = {
  click: "Follow a numbered link from a Codex page.",
  screenshot: "Capture a PDF page, numbered from zero.",
  literature_search_query: "Search scientific papers on supported models.",
  weather: "Look up weather by city.",
  finance: "Look up a symbol. Use equity, fund, index or crypto.",
  sports: "Use schedule or standings with a league.",
  time: "Look up time by UTC offset.",
};
const extraTask: Partial<Record<string, Task>> = { click: "fetch", literature_search_query: "search" };
const mapped = { search: "search_query", fetch: "open", find: "find", images: "image_query" } as const;
const entry = (tool: string, description: string, schema: Record<string, string>, alias?: string): Extra => ({
  source: "codex",
  provider: "codex",
  tool,
  description,
  ...(alias ? { alias } : {}),
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: Object.keys(schema),
    properties: Object.fromEntries(Object.entries(schema).map(([k, type]) => [k, { type }])),
  },
});
export function codexCatalog(s: Info, all = false): Extra[] {
  if (!enabled(s, "codex")) return [];
  const result: Extra[] = [];
  for (const name of extraCommands) {
    if (!extraEnabled(s.config, "codex", name)) continue;
    if (name === "screenshot" && s.config.settings.overrides.screenshot === "off") continue;
    const task = extraTask[name];
    if (task && !eligible(s, task).includes("codex")) continue;
    result.push(entry(name, desc[name], fields[name]));
  }
  if (all)
    for (const task of Object.keys(mapped) as (keyof typeof mapped)[]) {
      if (!eligible(s, task).includes("codex")) continue;
      const schema: Record<string, string> =
        task === "find"
          ? { ref_id: "string", pattern: "string" }
          : task === "fetch"
            ? { ref_id: "string" }
            : { q: "string" };
      result.push(
        entry(mapped[task], "Codex " + task, schema, task === "find" ? "web_fetch" : "web_" + task),
      );
    }
  return result;
}
function target(v: string) {
  if (/^turn\d+[a-zA-Z]+\d+$/.test(v)) return v;
  return publicUrl(v);
}
class SearchUnavailable extends Error {}

// An inaccessible page may be returned in a successful HTTP envelope. Match
// the provider's terminal diagnostic, never words inside a numbered page.
function inaccessible(output: string) {
  const text = output.trim();
  return !/^L\d+:/m.test(text) &&
    /^(?:URL \S+ is not accessible via this tool\.?|Error fetching (?:https?:\/\/|turn\d+)[^\r\n]*)$/i.test(
      text.slice(text.lastIndexOf("\n") + 1).trim(),
    );
}

function resultUrl(value: unknown) {
  if (!str(value)) return;
  try {
    return publicUrl(str(value));
  } catch {
    // Drop a malformed link without losing the report or other citations.
    return;
  }
}

export function sessionSearch(transport: typeof fetch = fetch) {
  let id = randomUUID(),
    bound = "";
  // Share the in-flight model lookup, then limit bursts of actual search commands.
  let active = 0;
  const queue = new Set<() => void>();
  async function limited<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (active < 2) active++;
    else {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      const cancel = () => {
        if (queue.delete(resolve)) reject(signal.reason);
      };
      queue.add(resolve);
      signal.addEventListener("abort", cancel, { once: true });
      try {
        await promise;
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    }
    try {
      signal.throwIfAborted();
      return await run();
    } finally {
      const next = queue.values().next().value;
      if (next) {
        queue.delete(next);
        next();
      } else active--;
    }
  }
  // Only overlapping requests share discovery. Each command still authorizes, selects
  // its model and checks access independently, even when another caller cancels.
  type Lookup = {
    token: string;
    controller: AbortController;
    readers: number;
    result: Promise<Row>;
  };
  const pending = new Map<string, Lookup>();
  async function catalog(
    scope: string,
    token: string,
    signal: AbortSignal,
    read: (signal: AbortSignal) => Promise<Row>,
  ) {
    signal.throwIfAborted();
    let job = pending.get(scope);
    if (!job || job.token !== token) {
      const controller = new AbortController();
      const result = Promise.resolve()
        .then(() => read(controller.signal))
        .finally(() => {
          if (pending.get(scope)?.controller === controller) pending.delete(scope);
        });
      job = { token, controller, readers: 0, result };
      pending.set(scope, job);
    }
    job.readers++;
    const cancelled = Promise.withResolvers<never>();
    const cancel = () => cancelled.reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      return await Promise.race([job.result, cancelled.promise]);
    } finally {
      signal.removeEventListener("abort", cancel);
      if (--job.readers === 0) {
        if (pending.get(scope) === job) pending.delete(scope);
        job.controller.abort();
      }
    }
  }
  async function send(s: Info, command: string, args: Row, login: SignIn, abort: AbortSignal) {
    const cfg = s.config.codex;
    if (!cfg.connection || !enabled(s, "codex")) throw Error("Codex is not connected.");
    const signal = AbortSignal.any([abort, AbortSignal.timeout(45000)]);
    signal.throwIfAborted();
    const auth = await login(cfg.connection);
    const h = headers(auth);
    async function json(path: string, requestSignal: AbortSignal, body?: Row) {
      requestSignal.throwIfAborted();
      if (body) auth.check?.();
      const res = await transport(base + path, {
        method: body ? "POST" : "GET",
        headers: h,
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        credentials: "omit",
        signal: requestSignal,
      });
      const phase = body ? command : "model catalog";
      if (!res.ok) {
        await res.body?.cancel();
        requestSignal.throwIfAborted();
        const message = "Codex " + phase + " failed. HTTP " + res.status + ".";
        const page = command === "open" || command === "find" || command === "click";
        if (body && (res.status >= 500 || (page && [403, 404, 408, 410, 429].includes(res.status)))) {
          auth.check?.();
          throw new SearchUnavailable(message);
        }
        throw Error(message);
      }
      if (!res.body) throw Error("Empty Codex " + phase + " response.");
      let text = "",
        bytes = 0;
      const decoder = new TextDecoder();
      for await (const part of res.body) {
        bytes += part.byteLength;
        if (bytes > 5_000_000) throw Error("Codex response exceeded 5 MB.");
        text += decoder.decode(part, { stream: true });
      }
      let data: unknown;
      try {
        data = JSON.parse((text + decoder.decode()).replaceAll(auth.token, "[redacted]"));
      } catch {
        throw Error("Invalid JSON in Codex " + phase + " response.");
      }
      if (!object(data) || data.error || data.success === false) throw Error("Codex rejected " + phase + ".");
      return data;
    }
    const scope = JSON.stringify([cfg.connection, h["chatgpt-account-id"], s.revision]);
    auth.check?.();
    const rows = await catalog(scope, auth.token, signal, (shared) =>
      json("/models?client_version=1.0.0", shared),
    );
    const model = pickModel(rows, cfg.model, auth.chatModel);
    if (!auth.models.includes(model))
      throw Error("Codex model " + model + " is unavailable in this session. Check the provider catalog.");
    const key = JSON.stringify([cfg.connection, h["chatgpt-account-id"], model, cfg.mode, s.revision]);
    if (key !== bound) {
      id = randomUUID();
      bound = key;
    }
    const body = {
      id,
      model,
      commands: { [command]: [args] },
      settings: {
        external_web_access: cfg.mode === "indexed" ? "indexed" : cfg.mode === "live",
        allowed_callers: ["direct"],
      },
      max_output_tokens: 8000,
    };
    const data = await limited(signal, () => json("/alpha/search", signal, body));
    auth.check?.();
    if (typeof data.output !== "string" || !data.output.trim())
      throw new SearchUnavailable("Codex returned no usable " + command + " output.");
    if (inaccessible(data.output))
      throw new SearchUnavailable("Codex " + command + " could not access this source.");
    if (data.results != null && !Array.isArray(data.results))
      throw new SearchUnavailable("Codex returned invalid " + command + " results.");
    return { output: data.output, results: Array.isArray(data.results) ? data.results.filter(object) : [] };
  }
  return {
    async request(s: Info, r: Request, login: SignIn, signal: AbortSignal): Promise<Answer> {
      const t = r.task === "fetch" && r.find !== undefined ? "find" : r.task;
      if (route(s, t, r.provider) !== "codex") throw Error("Codex was not selected.");
      if (t !== "search" && t !== "fetch" && t !== "find" && t !== "images")
        throw Error("Unsupported Codex capability.");
      if (!r.value.trim() || (t === "find" && !r.find?.trim())) throw Error("Empty Codex argument.");
      const args =
        t === "fetch" || t === "find"
          ? { ref_id: target(r.value), ...(t === "find" ? { pattern: r.find } : {}) }
          : { q: r.value };
      let data;
      try {
        data = await send(s, mapped[t], args, login, signal);
      } catch (e) {
        if (!(e instanceof SearchUnavailable)) throw e;
        // A failed lookup is distinct from a successful search with no matches.
        // Keep Promise.all siblings usable, including in Roam Code Mode.
        return { provider: "codex", error: e.message, report: e.message, results: [] };
      }
      const results: Answer["results"] = [];
      for (const item of data.results) {
        const image = resultUrl(item.image_url),
          url = resultUrl(item.url);
        const ref = str(item.ref_id);
        results.push({
          title: str(item.title) || url || "Codex",
          text: [ref, str(item.snippet)].filter(Boolean).join(" ").slice(0, 2000),
          ...(url ? { url } : {}),
          ...(image ? { image } : {}),
        });
        if (results.length >= (r.limit ?? 5)) break;
      }
      return { provider: "codex", report: data.output, results };
    },
    async extra(s: Info, r: CallExtra, login: SignIn, signal: AbortSignal): Promise<ExtraResult> {
      const item = codexCatalog(s, true).find((t) => t.tool === r.tool);
      if (!item || r.provider !== "codex") throw Error("Unknown or disabled Codex command.");
      const args: Row = { ...r.arguments };
      const shape = (item.inputSchema as Row).properties as Record<string, { type: string }>;
      if (Object.keys(args).length !== Object.keys(shape).length)
        throw Error("Check Codex command arguments.");
      for (const [name, field] of Object.entries(shape)) {
        const v = args[name];
        if (
          field.type === "integer"
            ? !(Number.isSafeInteger(v) && Number(v) >= 0)
            : !str(v).trim() || str(v).length > 2048
        )
          throw Error("Invalid Codex argument " + name + ".");
      }
      if ("ref_id" in args) args.ref_id = target(str(args.ref_id));
      try {
        const result = await send(s, r.tool, args, login, signal);
        return { provider: "codex", tool: r.tool, isError: false, result };
      } catch (e) {
        if (!(e instanceof SearchUnavailable)) throw e;
        return { provider: "codex", tool: r.tool, isError: true, result: { error: e.message } };
      }
    },
  };
}
