import type { McpClient, McpTransport } from "@earendil-works/pi-mcp";
import { catalogCache, isDue, memoryCatalogs, type CatalogStore, type Tool } from "./cache.ts";
import { keys, type ApiKey } from "./shared.ts";
import { codexCatalog } from "./codex.ts";
import type {
  Info,
  Key,
  Task,
  Catalog,
  Extra,
  CallExtra,
  ListExtras,
  ExtraResult,
  Request,
} from "./contract.ts";
import { capability, extraEnabled, eligible, enabled, route, titles } from "./routing.ts";
import { dispatch, publicUrl } from "./services.ts";

export type Credentials = <T>(provider: Key, fn: (secret: string) => Promise<T>) => Promise<T>;
export type TransportFactory = (provider: Key, token: string) => McpTransport;
export function makeExtras(
  {
    McpClient,
    McpHttpError,
    McpTimeoutError,
    StreamableHttpTransport,
    StdioTransport,
  }: Pick<
    typeof import("@earendil-works/pi-mcp"),
    "McpClient" | "McpHttpError" | "McpTimeoutError" | "StreamableHttpTransport" | "StdioTransport"
  >,
  store: CatalogStore = memoryCatalogs(),
) {
  const maxMessageBytes = 4_000_000;
  // Only fixed provider destinations. Neither the agent nor the remote catalog can supply a server URL or a command.
  const transportFor: TransportFactory = (provider, token) => {
    if (provider === "codex") throw Error("Codex has no MCP transport.");
    if (provider === "brave") {
      return new StdioTransport({
        command: "brave-search-mcp-server",
        args: ["--transport", "stdio"],
        inheritEnv: false,
        env: { PATH: process.env.PATH ?? "", BRAVE_API_KEY: token },
        stderr: "pipe",
        maxMessageBytes,
      });
    }
    const url =
      provider === "exa"
        ? "https://mcp.exa.ai/mcp?tools=web_search_exa,web_fetch_exa,web_search_advanced_exa,agent_run"
        : provider === "tavily"
          ? "https://mcp.tavily.com/mcp/"
          : "https://mcp.firecrawl.dev/v2/mcp";
    return new StreamableHttpTransport({
      url,
      headers: provider === "exa" ? { "x-api-key": token } : { Authorization: "Bearer " + token },
      fetch: (input, init) => fetch(input, { ...init, redirect: "error", credentials: "omit" }),
      openGetStream: false,
      reconnect: { maxRetries: 0 },
      maxMessageBytes,
    });
  };
  const aliases: Record<Key, Record<string, Task>> = {
    codex: {},
    exa: { web_search_exa: "search", web_fetch_exa: "fetch", crawling_exa: "fetch" },
    tavily: {
      tavily_search: "search",
      tavily_extract: "fetch",
      tavily_crawl: "crawl",
      tavily_map: "map",
      tavily_research: "research",
    },
    firecrawl: {
      firecrawl_scrape: "fetch",
      firecrawl_search: "search",
      firecrawl_crawl: "crawl",
      firecrawl_map: "map",
    },
    brave: { brave_web_search: "search", brave_news_search: "news", brave_image_search: "images" },
  };
  // Extra tools with a known task still obey its permission and routing settings.
  const related: Record<Key, Record<string, Task>> = {
    codex: {},
    exa: {
      web_search_advanced_exa: "search",
      agent_run: "research",
      deep_researcher_start: "research",
      deep_researcher_check: "research",
    },
    brave: { brave_video_search: "videos", brave_local_search: "local" },
    tavily: {},
    firecrawl: {
      firecrawl_extract: "extract",
      firecrawl_screenshot: "screenshot",
      firecrawl_check_crawl_status: "crawl",
      firecrawl_agent: "research",
    },
  };
  const stringField = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });
  const schema = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
    type: "object",
    properties,
    required,
    additionalProperties: false,
  });
  const query = schema({ query: stringField(400), limit: { type: "integer", minimum: 1, maximum: 10 } }, [
    "query",
  ]);
  const url = stringField(2048);
  function validateArgs(shape: ReturnType<typeof schema>, args: Record<string, unknown>) {
    if (shape.required.some((k) => !Object.hasOwn(args, k))) throw Error("Missing required argument.");
    for (const [k, v] of Object.entries(args)) {
      if (!Object.hasOwn(shape.properties, k)) throw Error("Unexpected argument " + k + ".");
      const field = shape.properties[k] as { type: string; maxLength: number };
      if (
        field.type === "integer"
          ? !(Number.isInteger(v) && Number(v) > 0 && Number(v) <= 10)
          : typeof v !== "string" || !v.trim() || v.length > field.maxLength
      )
        throw Error("Invalid argument " + k + ".");
    }
  }
  const helpers = {
    web_find: {
      task: "find",
      schema: schema({ url, find: stringField(100) }),
      description: "Locate a phrase in a public page.",
    },
    web_extract: {
      task: "extract",
      schema: schema({ url, prompt: stringField(500) }),
      description: "Extract structured data from a page as JSON.",
    },
    web_screenshot: {
      task: "screenshot",
      schema: schema({ url }),
      description: "Capture a public page and return the screenshot link.",
    },
    web_videos: { task: "videos", schema: query, description: "Find videos by query." },
    web_local: {
      task: "local",
      schema: query,
      description: "Find local businesses. Include the city or neighborhood.",
    },
  } as const;
  const helper = (name: string) =>
    Object.hasOwn(helpers, name) ? helpers[name as keyof typeof helpers] : undefined;
  function policy(provider: Key, tool: string) {
    const key = tool.toLowerCase().replaceAll("-", "_");
    const match = (map: Record<Key, Record<string, Task>>) =>
      Object.hasOwn(map[provider], key) ? map[provider][key] : undefined;
    return { alias: match(aliases), related: match(related) };
  }
  function allowed(s: Info, k: Key, t: Task) {
    const list = eligible(s, t);
    return s.config.mode === "strict" ? list[0] === k : list.includes(k);
  }
  function visible(s: Info, k: Key, tool: string) {
    if (!extraEnabled(s.config, k, tool)) return false;
    const { alias, related } = policy(k, tool);
    if (alias || related) {
      // A few native tasks have no REST adapter on the same provider. Honor Off without inventing strict routes.
      const task = (alias ?? related)!;
      if (k === "firecrawl" && task === "research")
        return s.config.mode !== "strict" && s.config.settings.overrides.research !== "off";
      return allowed(s, k, task);
    }
    return true;
  }
  const cache = catalogCache(store);
  function status(k: ApiKey) {
    const row = cache.read(k);
    return {
      service: k,
      lastDiscoveredAt: row?.lastDiscoveredAt ?? 0,
      checkedAt: row?.checkedAt ?? 0,
      error: row?.error ?? "",
      names: (row?.tools ?? [])
        .map((t) => t.name)
        .filter((name) => !helper(name) && !policy(k, name).alias)
        .sort(),
    };
  }
  function availability(s: Info): "available" | "unknown" | "empty" {
    if (codexCatalog(s).length) return "available";
    let unknown = false;
    for (const k of keys) {
      if (k === "codex" || !enabled(s, k)) continue;
      if (Object.values(helpers).some((h) => allowed(s, k, h.task))) return "available";
      const row = cache.read(k);
      if (!row || isDue(row)) unknown = true;
      else if (
        row.tools.some((t) => {
          if (helper(t.name) || !visible(s, k, t.name)) return false;
          const { alias } = policy(k, t.name);
          return !alias || addsOptions(alias, t.inputSchema);
        })
      )
        return "available";
    }
    return unknown ? "unknown" : "empty";
  }
  function addsOptions(task: Task, schema: Tool["inputSchema"]) {
    // A provider's alternate spelling of query, URL or result count isn't a new option.
    const fields =
      task === "fetch" || task === "map"
        ? ["url", "find"]
        : task === "crawl"
          ? ["url"]
          : ["query", "q", "searchquery"];
    const counts = ["limit", "count", "maxresults", "numresults", "resultcount"];
    if (schema.additionalProperties || schema.anyOf || schema.oneOf || schema.allOf || schema.$ref)
      return true;
    return Object.entries(schema.properties ?? {}).some(([field, spec]) => {
      const key = field.toLowerCase().replace(/[-_]/g, "");
      if (fields.includes(key)) return false;
      if (!counts.includes(key)) return true;
      return (
        !!spec &&
        typeof spec === "object" &&
        "maximum" in spec &&
        typeof spec.maximum === "number" &&
        spec.maximum > 10
      );
    });
  }
  function nativeEntry(s: Info, k: Key, t: Tool): Extra | undefined {
    if (!visible(s, k, t.name) || helper(t.name) || t.name.length > 256) return;
    const { alias } = policy(k, t.name);
    return {
      provider: k,
      source: "mcp",
      tool: t.name,
      description: (t.description ?? t.title ?? "").slice(0, 2000),
      inputSchema: t.inputSchema,
      ...(alias ? { alias: "web_" + alias } : {}),
      ...(t.annotations ? { annotations: t.annotations } : {}),
    };
  }
  function checkOptions(s: Info, k: Key, tool: string, args: Record<string, unknown>) {
    const check = (task: Task) => route(s, task, k);
    const name = tool.toLowerCase().replaceAll("-", "_");
    if (name === "tavily_search") {
      if (args.topic === "news") check("news");
      if (
        args.include_images &&
        (s.config.mode === "strict" ||
          s.config.settings.overrides.images === "off" ||
          !capability(s.config, k, "images"))
      )
        throw Error("Images disabled.");
    }
    if (name === "firecrawl_search" && Array.isArray(args.sources)) {
      for (const entry of args.sources) {
        const type = typeof entry === "string" ? entry : entry?.type;
        if (type === "news" || type === "images") check(type);
      }
    }
    if (k === "firecrawl") {
      const checkFormats = (value: unknown) => {
        if (!Array.isArray(value)) return;
        for (const f of value) {
          const format = typeof f === "string" ? f : f?.type;
          if (format === "json") check("extract");
          if (format === "screenshot" || format === "screenshot@fullPage") check("screenshot");
        }
      };
      checkFormats(args.formats);
      if (args.scrapeOptions && typeof args.scrapeOptions === "object")
        checkFormats((args.scrapeOptions as Record<string, unknown>).formats);
    }
    for (const v of [args.url, ...(Array.isArray(args.urls) ? args.urls : [])])
      if (typeof v === "string") publicUrl(v);
  }
  function clean<T>(data: T, key: string): T {
    const json = JSON.stringify(data);
    if (json.length > 1_000_000) throw Error("Response too large.");
    return JSON.parse(json, (field, value) => {
      if (field.includes(key)) throw Error("Provider echoed a credential in a property name.");
      return typeof value === "string" ? value.replaceAll(key, "[redacted]") : value;
    });
  }
  async function native<T>(
    k: ApiKey,
    auth: Credentials,
    signal: AbortSignal,
    factory: TransportFactory,
    run: (client: McpClient) => Promise<T>,
    stepName: string,
  ) {
    signal.throwIfAborted();
    return auth(k, async (key) => {
      const client = new McpClient({
        name: "web-compass",
        version: "0.3.0",
        connectTimeoutMs: 12000,
        requestTimeoutMs: 20000,
      });
      const abort = () => {
        void client.close().catch(() => {});
      };
      signal.addEventListener("abort", abort, { once: true });
      let step = "connect";
      try {
        signal.throwIfAborted();
        await client.connect(factory(k, key));
        step = stepName;
        return clean(await run(client), key);
      } catch (error) {
        signal.throwIfAborted();
        const reason =
          error instanceof McpHttpError
            ? "HTTP " + error.status
            : error instanceof McpTimeoutError
              ? "Timed out."
              : error instanceof Error
                ? error.message.replaceAll(key, "[redacted]").slice(0, 320)
                : "Unexpected MCP error.";
        throw Error(titles[k] + " MCP failed to " + step + ". " + reason);
      } finally {
        signal.removeEventListener("abort", abort);
        await client.close().catch(() => {});
      }
    });
  }
  async function ensure(
    s: Info,
    k: ApiKey,
    auth: Credentials,
    signal: AbortSignal,
    factory = transportFor,
    force = false,
  ) {
    if (!enabled(s, k)) throw Error(titles[k] + " is paused or has no API key.");
    signal.throwIfAborted();
    const row = await cache.get(
      k,
      () =>
        native(
          k,
          auth,
          signal,
          factory,
          async (client) => {
            const tools = await client.listTools({ signal });
            signal.throwIfAborted();
            return tools
              .filter((t) => t.name && t.name.length <= 256)
              .map((t) => ({
                name: t.name,
                inputSchema: t.inputSchema,
                description: (t.description ?? t.title ?? "").slice(0, 2000),
                ...(t.annotations ? { annotations: t.annotations } : {}),
              }));
          },
          "list tools",
        ),
      force,
    );
    signal.throwIfAborted();
    return row;
  }
  async function inspectTools(
    s: Info,
    k: ApiKey,
    auth: Credentials,
    signal: AbortSignal,
    factory = transportFor,
  ) {
    const row = await ensure(s, k, auth, signal, factory, true);
    if (row.error) throw Error(row.error);
    return status(k).names;
  }
  async function listExtras(
    s: Info,
    q: ListExtras,
    auth: Credentials,
    signal: AbortSignal,
    factory = transportFor,
  ): Promise<Catalog> {
    if (q.provider && !enabled(s, q.provider))
      throw Error(titles[q.provider] + " is paused or has no API key.");
    const providers = keys.filter((k) => enabled(s, k) && (!q.provider || k === q.provider));
    const lists = await Promise.all(
      providers.map(async (k) => {
        if (k === "codex") return codexCatalog(s, q.include_aliased);
        const catalog = await ensure(s, k, auth, signal, factory);
        if (catalog.error) throw Error(catalog.error);
        const entries = catalog.tools.flatMap((t) => {
          const row = nativeEntry(s, k, t);
          return row && (!row.alias || q.include_aliased) ? [row] : [];
        });
        for (const [tool, h] of Object.entries(helpers)) {
          if (!allowed(s, k, h.task)) continue;
          entries.push({
            source: "plugin",
            tool,
            provider: k,
            description: h.description,
            inputSchema: h.schema,
          });
        }
        return entries;
      }),
    );
    const match = q.query?.trim().toLowerCase();
    const all = lists
      .flat()
      .filter(
        (t) => !match || [t.provider, t.tool, t.alias, t.description].join(" ").toLowerCase().includes(match),
      );
    const start = q.offset ?? 0;
    const tools = all.slice(start, start + (q.limit ?? 15));
    const end = start + tools.length;
    return { tools, total: all.length, ...(end < all.length ? { next_offset: end } : {}) };
  }
  async function callExtra(
    s: Info,
    q: CallExtra,
    auth: Credentials,
    signal: AbortSignal,
    factory = transportFor,
    checkRevision = () => {},
  ): Promise<ExtraResult> {
    const { provider: k, tool, arguments: args } = q;
    if (!enabled(s, k)) throw Error(titles[k] + " is paused or has no API key.");
    if (JSON.stringify(args).length > 100000) throw Error("Arguments too large.");
    if (k === "codex") throw Error("Use the session Codex connection.");
    const h = helper(tool);
    if (h) {
      route(s, h.task, k);
      const params = args as Record<string, unknown>;
      validateArgs(h.schema, args);
      const request: Request = {
        task: h.task,
        provider: k,
        value: String(params.query ?? params.url),
        limit: params.limit as number | undefined,
        find: params.find as string | undefined,
        prompt: params.prompt as string | undefined,
      };
      await ensure(s, k, auth, signal, factory);
      checkRevision();
      const result = await dispatch(s, request, auth, signal);
      return { provider: k, tool, result, isError: false };
    }
    if (!visible(s, k, tool)) throw Error("Tool unavailable under current settings.");
    checkOptions(s, k, tool, args);
    const catalog = await ensure(s, k, auth, signal, factory);
    if (catalog.error) throw Error(catalog.error);
    const matches = catalog.tools.filter((t) => t.name === tool);
    if (matches.length !== 1)
      throw Error("Expected one catalog entry for " + tool + ", got " + matches.length + ".");
    const required = matches[0].inputSchema.required;
    if (Array.isArray(required))
      for (const name of required)
        if (!Object.hasOwn(args, name)) throw Error(tool + " requires argument " + name + ".");
    checkRevision();
    return native(
      k,
      auth,
      signal,
      factory,
      async (client) => {
        checkRevision();
        signal.throwIfAborted();
        const { content, structuredContent, isError } = await client.callTool(tool, args, {
          signal,
          timeoutMs: 100000,
        });
        if (isError) {
          const detail = content.find((c) => c.type === "text");
          throw Error(tool + " failed. " + (detail?.text ?? "Provider returned an MCP tool error."));
        }
        return {
          provider: k,
          tool,
          isError: false,
          result: { content, ...(structuredContent !== undefined ? { structuredContent } : {}) },
        };
      },
      "call tool",
    );
  }

  return { listExtras, callExtra, inspectTools, transportFor, availability, ensure, status };
}
