import { it } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { extension } from "../cli.ts";
import { defaults } from "../routing.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
it("CLI keeps its own preferences and routes a Qwen agent to the Pi Codex login", async () => {
  const dir = await mkdtemp(join(tmpdir(), "compass-cli-"));
  const tools = new Map(),
    events = new Map(),
    commands = new Map();
  const pi = {
    registerTool: (t: any) => tools.set(t.name, t),
    on: (k: string, f: unknown) => events.set(k, f),
    registerCommand: (k: string, v: unknown) => commands.set(k, v),
  } as unknown as ExtensionAPI;
  const sequence = [0, 0, 0, -1, 2, 0, 0, -1];
  const token =
    "test." +
    Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "test" } })).toString(
      "base64url",
    ) +
    ".test";
  const ctx = {
    hasUI: true,
    model: { provider: "qwen", id: "other" },
    ui: { select: async (_: string, items: string[]) => items[sequence.shift()!] },
    modelRegistry: {
      getAvailable: () => [
        { provider: "openai-codex", id: "other", api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api" },
        {
          provider: "openai-codex",
          id: "demo",
          api: "openai-codex-responses",
          baseUrl: "https://chatgpt.com/backend-api",
        },
      ],
      isUsingOAuth: () => true,
      getProviderAuth: async (p: string) => {
        assert.equal(p, "openai-codex");
        return { auth: { apiKey: token } };
      },
    },
  };
  const original = globalThis.fetch;
  try {
    const paths: string[] = [];
    globalThis.fetch = async (url, init) => {
      paths.push(String(url));
      if (init?.method === "GET") return Response.json({ models: [{ slug: "demo", priority: 1 }, { slug: "other", priority: 2 }] });
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, body.commands.search_query[0].q === "follow" ? "other" : "demo");
      if (body.commands.search_query[0].q === "blocked")
        return Response.json({ output: "URL https://example.org is not accessible via this tool." });
      return Response.json({ output: "Search result", results: [] });
    };
    extension(pi, dir);
    assert.equal(tools.size, 9);
    await commands.get("web-compass").handler("", ctx);
    const file = await readFile(join(dir, "web-compass.json"), "utf8");
    assert.equal(JSON.parse(file).settings.defaults.search, "codex");
    assert.ok(!file.includes(token));
    const event = {
      systemPromptOptions: { selectedTools: [...tools.keys(), "read"], promptGuidelines: [], sections: {} },
    };
    await events.get("before_agent_start")(event, ctx);
    assert.ok(event.systemPromptOptions.selectedTools.includes("read"));
    assert.ok(!event.systemPromptOptions.selectedTools.includes("web_research"));
    assert.match(JSON.stringify(event.systemPromptOptions.sections), /direct evidence/);
    const result = await tools.get("web_search").execute("one", { query: "example" }, undefined, null, ctx);
    assert.equal(result.details.report, "Search result");
    assert.equal(paths.length, 2);
    assert.ok(paths[1].endsWith("/alpha/search"));
    ctx.model.provider = "openai-codex";
    const followed = await tools.get("web_search").execute("same", { query: "follow" }, undefined, null, ctx);
    assert.equal(followed.details.report, "Search result");
    ctx.model.provider = "qwen";
    const failed = await tools.get("web_search").execute("two", { query: "blocked" }, undefined, null, ctx);
    assert.match(failed.details.error, /could not access/);
    assert.deepEqual(failed.details.results, []);
    assert.match(failed.content[0].text, /could not access/);
  } finally {
    globalThis.fetch = original;
    await rm(dir, { recursive: true, force: true });
  }
});

it("Pi discovers new keys once, persists across sessions and refreshes only on demand", async () => {
  const dir = await mkdtemp(join(tmpdir(), "compass-cli-list-"));
  const events = new Map(),
    tools = new Map();
  const pi = {
    registerTool: (t: any) => tools.set(t.name, t),
    on: (k: string, f: unknown) => events.set(k, f),
    registerCommand: () => {},
  } as unknown as ExtensionAPI;
  const key = process.env.TAVILY_API_KEY;
  const original = globalThis.fetch;
  try {
    process.env.TAVILY_API_KEY = "fixture-key";
    await writeFile(
      join(dir, "web-compass.json"),
      JSON.stringify({ ...defaults, paused: ["brave", "firecrawl", "exa"], disabled: ["tavily:task:find"] }),
    );
    let requests = 0;
    globalThis.fetch = async (_, init) => {
      const req = JSON.parse(String(init?.body));
      if (req.method === "tools/list") requests++;
      if (req.id == null) return new Response(null, { status: 202 });
      const result =
        req.method === "initialize"
          ? {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "fixture", version: "1" },
            }
          : { tools: [] };
      return Response.json({ jsonrpc: "2.0", id: req.id, result });
    };
    extension(pi, dir);
    const check = async (expected: boolean) => {
      const p = { selectedTools: [...tools.keys(), "read"], promptGuidelines: [], sections: {} };
      await events.get("before_agent_start")({ systemPromptOptions: p });
      for (const name of ["web_call_extra_tool", "web_list_extra_tools"])
        assert.equal(p.selectedTools.includes(name), expected);
      assert.ok(p.selectedTools.includes("read") && p.selectedTools.includes("web_search"));
    };
    const start = () => events.get("session_start")({}, { hasUI: false });
    const list = () => tools.get("web_list_extra_tools").execute("one", { provider: "tavily" });
    await start();
    assert.equal(requests, 1);
    await check(false);
    await list();
    extension(pi, dir);
    await start();
    await check(false);
    assert.equal(requests, 1);
    const file = join(dir, "web-compass-tavily.json");
    const text = await readFile(file, "utf8");
    assert.ok(!text.includes("fixture-key"));
    const saved = JSON.parse(text);
    assert.ok(saved.row.lastDiscoveredAt > 0);
    saved.row.checkedAt -= 86_400_000;
    await writeFile(file, JSON.stringify(saved));
    extension(pi, dir);
    await start();
    await check(true);
    assert.equal(requests, 1);
    await Promise.all([list(), list()]);
    assert.equal(requests, 2);
    await check(false);
    process.env.TAVILY_API_KEY = "replacement";
    await start();
    assert.equal(requests, 3);
  } finally {
    globalThis.fetch = original;
    if (key === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = key;
    await rm(dir, { recursive: true, force: true });
  }
});
