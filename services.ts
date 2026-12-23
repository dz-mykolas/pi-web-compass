import type { Answer, Key, Info, Request } from "./contract.ts";
import { choices, route, titles } from "./routing.ts";

type Rows = Answer["results"];
type Dict = Record<string, unknown>;
const record = (v: unknown): Dict => (v && typeof v === "object" ? (v as Dict) : {});
const string = (v: unknown) => (typeof v === "string" ? v : "");
const items = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/**
 * Only HTTP(S) public host names, never IP literals, credentials or unusual ports.
 * Page addresses are sent as data to the selected service, never opened by the server.
 */
export function publicUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw Error("Use an absolute web URL.");
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !["http:", "https:"].includes(u.protocol) ||
    u.username ||
    u.password ||
    u.port ||
    !host.includes(".") ||
    !/[a-z]/.test(host.split(".").at(-1)!) ||
    host.includes(":") ||
    /\.(localhost|home|local|internal|lan|test|invalid|onion|arpa)$/.test(host)
  )
    throw Error("Use a public website URL without credentials or custom ports.");
  return u.href;
}
function safe(s: unknown) {
  try {
    return publicUrl(string(s));
  } catch {
    return "";
  }
}
export function build(k: Key, key: string, a: Request) {
  const limit = a.limit ?? 5;
  const value = a.value.trim();
  if (!value) throw Error("Enter a nonempty query or URL.");
  if (!choices[a.task].includes(k)) throw Error("Unsupported provider.");
  if (a.task === "find" && !a.find?.trim()) throw Error("Enter a phrase to find.");
  if (a.task === "extract" && !a.prompt?.trim()) throw Error("Describe the fields to extract.");
  const read = a.task === "fetch" || a.task === "find",
    map = a.task === "map",
    news = a.task === "news",
    images = a.task === "images";
  const address = read || map || ["extract", "screenshot", "crawl"].includes(a.task);
  if (!address && value.length > 400) throw Error("Query too long.");
  const url = address ? publicUrl(value) : "";
  const post = (endpoint: string, payload: unknown): [string, RequestInit] => [
    endpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(k === "exa" ? { "x-api-key": key } : { Authorization: "Bearer " + key }),
      },
      body: JSON.stringify(payload),
    },
  ];
  switch (k) {
    case "codex":
      throw Error("Codex requires the host connection.");
    case "brave": {
      const path = a.task === "videos" ? "videos" : images ? "images" : news ? "news" : "web";
      const params = new URLSearchParams({ q: value, count: String(limit) });
      return [
        "https://api.search.brave.com/res/v1/" + path + "/search?" + params,
        { headers: { "X-Subscription-Token": key, Accept: "application/json" } },
      ] as [string, RequestInit];
    }
    case "exa":
      if (a.task === "research")
        return post("https://api.exa.ai/search", {
          query: value,
          type: "deep",
          numResults: limit,
          contents: { highlights: true },
          outputSchema: {
            type: "text",
            description: "A concise research report with citations to the sources.",
          },
        });
      return read
        ? post("https://api.exa.ai/contents", { urls: [url], text: true })
        : post("https://api.exa.ai/search", {
            query: value,
            numResults: limit,
            contents: { highlights: true },
            ...(news ? { category: "news" } : {}),
          });
    case "tavily":
      if (a.task === "research")
        return post("https://api.tavily.com/research", { input: value, model: "mini", stream: false });
      if (a.task === "crawl")
        return post("https://api.tavily.com/crawl", {
          url,
          max_depth: 1,
          limit,
          allow_external: false,
          timeout: 55,
        });
      if (map) return post("https://api.tavily.com/map", { url, limit, max_depth: 1 });
      if (read) return post("https://api.tavily.com/extract", { urls: [url], format: "markdown" });
      return post("https://api.tavily.com/search", {
        query: value,
        topic: news ? "news" : "general",
        max_results: limit,
      });
    case "firecrawl":
      if (a.task === "crawl")
        return post("https://api.firecrawl.dev/v2/crawl", {
          url,
          limit,
          allowExternalLinks: false,
          scrapeOptions: { formats: ["markdown"] },
        });
      if (a.task === "extract" || a.task === "screenshot")
        return post("https://api.firecrawl.dev/v2/scrape", {
          url,
          formats: [
            a.task === "extract"
              ? { type: "json", prompt: a.prompt }
              : { type: "screenshot", fullPage: true },
          ],
        });
      if (map) return post("https://api.firecrawl.dev/v2/map", { url, limit });
      if (read)
        return post("https://api.firecrawl.dev/v2/scrape", {
          url,
          formats: ["markdown"],
          onlyMainContent: true,
        });
      return post("https://api.firecrawl.dev/v2/search", {
        query: value,
        limit,
        sources: [images ? "images" : news ? "news" : "web"],
      });
  }
}

export function parse(k: Key, a: Request, data: unknown): Rows {
  const root = record(data),
    d = record(root.data);
  if (
    root.success === false ||
    root.error ||
    items(root.failed_results).length ||
    items(root.statuses).some((r) => record(r).status === "error")
  )
    throw Error("Provider could not process this request.");
  const limit = a.limit ?? 5;
  if (a.task === "screenshot") {
    const image = safe(d.screenshot);
    if (!image) throw Error("The provider returned no screenshot link.");
    return [
      {
        title: string(record(d.metadata).title) || "Screenshot",
        url: publicUrl(a.value),
        text: "Page screenshot",
        image,
      },
    ];
  }
  if (a.task === "extract") {
    if (d.json == null) throw Error("The provider returned no structured data.");
    const text = JSON.stringify(d.json);
    if (text.length > 32000) throw Error("The result is too large. Request fewer fields.");
    return [{ title: string(record(d.metadata).title) || "Extracted data", url: publicUrl(a.value), text }];
  }
  if (a.task === "local") {
    const locations = record(root.locations).results;
    if (!Array.isArray(locations))
      throw Error("Missing local results. Check the Brave plan and include a location.");
    return locations.slice(0, limit).map((raw) => {
      const r = record(raw),
        addr = record(r.address);
      const url = safe(r.url || r.website);
      return {
        title: string(r.title) || string(r.name) || "Location",
        ...(url ? { url } : {}),
        text: [
          string(addr.streetAddress),
          string(addr.addressLocality),
          string(addr.addressCountry),
          string(r.phone),
          string(r.description),
        ]
          .filter(Boolean)
          .join(", ")
          .slice(0, 1050),
      };
    });
  }
  if (a.task === "crawl") {
    const rows = k === "firecrawl" ? root.data : root.results;
    if (!Array.isArray(rows)) throw Error("No crawl results returned.");
    const hits: Rows = [];
    for (const entry of rows) {
      const r = record(entry),
        meta = record(r.metadata);
      const url = safe(r.url || meta.sourceURL || meta.url);
      const text = string(r.markdown || r.raw_content).slice(0, 4500);
      if (url && text) hits.push({ url, title: string(r.title || meta.title) || url, text });
      if (hits.length >= limit) break;
    }
    return hits;
  }
  if (a.task === "fetch" || a.task === "find") {
    const r = k === "firecrawl" ? d : record(items(root.results)[0]);
    const content = string(r.text || r.raw_content || r.markdown);
    if (!content) throw Error("No readable page returned.");
    const needle = a.find?.trim();
    const idx = needle ? content.toLowerCase().indexOf(needle.toLowerCase()) : 0;
    const start = Math.max(0, idx - 1000),
      end = start + (needle ? 2700 : 22000);
    const text =
      idx < 0
        ? "No matching passage in the retrieved text."
        : (start ? "…" : "") + content.slice(start, end) + (end < content.length ? "…" : "");
    return [
      {
        url: publicUrl(a.value),
        title: string(r.title || record(r.metadata).title).slice(0, 300) || a.value,
        text,
      },
    ];
  }
  const rows =
    a.task === "research" && k === "tavily"
      ? root.sources
      : a.task === "map"
        ? k === "firecrawl"
          ? root.links
          : root.results
        : k === "firecrawl"
          ? d[a.task === "search" ? "web" : a.task]
          : k === "brave" && a.task === "search"
            ? record(root.web).results
            : root.results;
  if (!Array.isArray(rows)) throw Error("Unexpected provider response.");
  const result: Rows = [];
  for (const raw of rows) {
    const r = record(raw);
    const url = safe(typeof raw === "string" ? raw : r.url);
    if (!url) continue;
    const image = safe(r.imageUrl || record(r.properties).url || record(r.thumbnail).src);
    const text = string(
      r.description || r.snippet || r.content || r.text || items(r.highlights).join(" "),
    ).slice(0, 1050);
    if (a.find && !url.toLowerCase().includes(a.find.toLowerCase())) continue;
    result.push({ title: string(r.title).slice(0, 300) || url, url, text, ...(image ? { image } : {}) });
    if (result.length >= limit) break;
  }
  return result;
}
async function requestJson(
  k: Key,
  [url, init]: [string, RequestInit],
  signal: AbortSignal,
  transport: typeof fetch,
  timeout = 18000,
) {
  const attempt = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  let response: Response;
  try {
    response = await transport(url, { ...init, signal: attempt, redirect: "error", credentials: "omit" });
  } catch (e) {
    signal.throwIfAborted();
    if (attempt.aborted) throw Error("Request timed out after " + timeout / 1000 + " seconds.");
    const code = (e as { cause?: { code?: unknown } })?.cause?.code;
    throw Error(
      "Network request failed" +
        (typeof code === "string" && /^[A-Z_0-9]+$/.test(code) ? " (" + code + ")" : "") +
        ".",
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    const status = response.status;
    const reason =
      status === 401 || status === 403
        ? "Check the key and account permissions."
        : status === 429
          ? "Rate limit reached."
          : status >= 500
            ? "Provider service error."
            : "The provider rejected the request.";
    throw Error("HTTP " + status + ". " + reason);
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error("No response.");
  const decoder = new TextDecoder();
  let bytes = 0,
    body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 5_000_000) {
        await reader.cancel();
        throw Error("Response exceeded 5 MB.");
      }
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    signal.throwIfAborted();
    if (bytes > 5_000_000) throw Error("Response exceeded 5 MB.");
    if (attempt.aborted) throw Error("Response timed out after " + timeout / 1000 + " seconds.");
    throw Error("Incomplete response.");
  }
  let json: unknown;
  try {
    json = JSON.parse(body + decoder.decode());
  } catch {
    throw Error("Invalid provider response.");
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) throw Error("Expected a JSON object.");
  const data = record(json);
  if (data.success === false || data.error || data.status === "failed" || data.status === "error")
    throw Error("The provider reported an error.");
  return data;
}
type Output = Pick<Answer, "results" | "report">;
function sleep(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, 2500);
    function stop() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", stop, { once: true });
  });
}
async function send(
  k: Key,
  key: string,
  a: Request,
  signal: AbortSignal,
  transport: typeof fetch,
): Promise<Output> {
  const slow = a.task === "research" || a.task === "crawl";
  let data = await requestJson(
    k,
    build(k, key, a),
    signal,
    transport,
    slow ? 65000 : ["extract", "screenshot"].includes(a.task) ? 36000 : 18000,
  );
  const job =
    a.task === "research" && k === "tavily"
      ? "research"
      : a.task === "crawl" && k === "firecrawl"
        ? "crawl"
        : null;
  if (job) {
    const id = string(job === "research" ? data.request_id : data.id);
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw Error("The service did not accept the job.");
    const endpoint =
      (job === "research" ? "https://api.tavily.com/research/" : "https://api.firecrawl.dev/v2/crawl/") + id;
    for (let i = 0; ; i++) {
      if (i) await sleep(signal);
      data = await requestJson(
        k,
        [endpoint, { headers: { Authorization: "Bearer " + key } }],
        signal,
        transport,
      );
      if (data.status === "completed") break;
      if (!["pending", "in_progress", "scraping", "queued", "processing"].includes(string(data.status)))
        throw Error("The provider stopped the job before completion.");
      if (i >= (job === "research" ? 80 : 34))
        throw Error("The job is still running. Provider charges may apply.");
    }
  }
  const results = parse(k, a, data);
  if (a.task === "research") {
    const report = string(k === "exa" ? record(data.output).content : data.content);
    if (!report) throw Error("The provider returned no report.");
    return { results, report: report.length > 40000 ? report.slice(0, 40000) + "…" : report };
  }
  return { results };
}
export async function dispatch(
  state: Info,
  req: Request,
  auth: (k: Key, f: (key: string) => Promise<Output>) => Promise<Output>,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<Answer> {
  if (req.task === "fetch" && req.find !== undefined) req = { ...req, task: "find" };
  const k = route(state, req.task, req.provider);
  if (k === "codex") throw Error("Use the session Codex connection.");
  signal.throwIfAborted();
  try {
    const output = await auth(k, (token) => send(k, token, req, signal, transport));
    return { provider: k, ...output };
  } catch (e) {
    signal.throwIfAborted();
    throw Error(
      titles[k] + " " + req.task + " failed. " + (e instanceof Error ? e.message : "Unknown provider error."),
      { cause: e },
    );
  }
}
