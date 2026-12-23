import { it } from "node:test";
import assert from "node:assert/strict";
import { StreamableHttpTransport } from "@earendil-works/pi-roam/v1/server";
import { defaults } from "../routing.ts";
import { type Info } from "../contract.ts";
import { createExtras, type Credentials, type TransportFactory } from "../extras.ts";
const { transportFor } = createExtras();
const secret = "example-test-credential";
const auth: Credentials = async (_, fn) => fn(secret);
const signal = new AbortController().signal;
const state = (): Info => ({
  config: { ...defaults },
  revision: 1,
  configured: ["tavily"],
});
const schema = { type: "object", properties: { query: { type: "string" } }, required: ["query"] };
const fixture =
  (names: string[], calls: unknown[] = [], isError = false, inputSchema: object = schema): TransportFactory =>
  (k, key) => {
    const remote = transportFor(k, key) as StreamableHttpTransport;
    return new StreamableHttpTransport({
      ...remote.options,
      fetch: async (url, init) => {
        assert.equal(new URL(url).hostname, "mcp.tavily.com");
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer " + secret);
        const req = JSON.parse(String(init?.body));
        if (req.id == null) return new Response(null, { status: 202 });
        const respond = (result: unknown) => Response.json({ jsonrpc: "2.0", id: req.id, result });
        if (req.method === "initialize")
          return respond({
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "fixture", version: "1" },
          });
        if (req.method === "tools/list")
          return respond({
            tools: names.map((name) => ({ name, inputSchema, description: "fixture" })),
          });
        assert.equal(req.method, "tools/call");
        calls.push(req.params);
        return respond({
          isError,
          content: [{ type: "text", text: "fixture response " + secret }],
          structuredContent: { result: 42 },
        });
      },
    });
  };
it("filters aliases before pagination and includes their schemas only on request", async () => {
  const { listExtras } = createExtras();
  const factory = fixture([
    "tavily-search",
    "tavily_extract",
    "tavily-map",
    "tavily-crawl",
    "tavily_research",
    "new_action",
    "advanced_action",
  ]);
  const s = state();
  const query = { provider: "tavily" as const, limit: 1 };
  const first = await listExtras(s, query, auth, signal, factory);

  assert.equal(first.tools[0].tool, "new_action");
  assert.equal(first.next_offset, 1);
  const second = await listExtras(s, { ...query, offset: first.next_offset }, auth, signal, factory);
  assert.equal(second.tools[0].tool, "advanced_action");
  const full = await listExtras(s, { provider: "tavily", include_aliased: true }, auth, signal, factory);
  assert.deepEqual(full.tools.map((t) => t.alias).filter(Boolean), ["web_search", "web_fetch", "web_map"]);
  assert.deepEqual(full.tools[0].inputSchema, schema);
  const filtered = await listExtras(s, { query: "advanced" }, auth, signal, factory);
  assert.deepEqual(
    filtered.tools.map((t) => t.tool),
    ["advanced_action"],
  );
});
it("checks names at call time, passes native fields through and redacts keys", async () => {
  const { callExtra } = createExtras();
  const calls: unknown[] = [];
  const factory = fixture(["tavily-search"], calls);
  const args = { query: "Lake District", filters: { dates: [1, 2] } };
  const req = { provider: "tavily" as const, tool: "tavily-search", arguments: args };
  const s = state();
  const output = await callExtra(s, req, auth, signal, factory);
  assert.deepEqual(calls, [{ name: req.tool, arguments: args }]);
  assert.doesNotMatch(JSON.stringify(output), /example-test-credential/);
  assert.match(JSON.stringify(output), /42/);
  await assert.rejects(callExtra(s, { ...req, tool: "removed_tool" }, auth, signal, factory));
  await assert.rejects(callExtra(s, { ...req, arguments: {} }, auth, signal, factory));
  await assert.rejects(
    callExtra(s, req, auth, signal, factory, () => {
      throw Error("changed");
    }),
  );
  assert.equal(calls.length, 1);
});
it("blocks paused, strict, disabled and unconfigured operations before contacting an MCP server", async () => {
  const { listExtras, callExtra } = createExtras();
  const s = state();
  let connections = 0;
  const deny: TransportFactory = () => {
    connections++;
    throw Error("forbidden");
  };
  const req = {
    provider: "tavily" as const,
    tool: "tavily-crawl",
    arguments: { url: "https://example.org" },
  };
  await assert.rejects(callExtra(s, req, auth, signal, deny));
  s.configured.push("exa");
  s.config.mode = "strict";
  await assert.rejects(callExtra(s, { ...req, tool: "tavily-search" }, auth, signal, deny));
  s.config.paused = ["tavily"];
  await assert.rejects(listExtras(s, { provider: "tavily" }, auth, signal, deny), /paused/);
  await assert.rejects(callExtra(s, { ...req, tool: "new_action" }, auth, signal, deny));
  s.config.paused = [];
  s.configured = ["exa"];
  await assert.rejects(callExtra(s, { ...req, tool: "new_action" }, auth, signal, deny));
  await assert.rejects(callExtra(s, { ...req, tool: "web_find", arguments: {} }, auth, signal, deny));
  assert.equal(connections, 0);
});
it("reports discovery errors without returning partial results or exposing credentials", async () => {
  const { listExtras } = createExtras();
  await assert.rejects(
    listExtras({ ...state(), configured: ["tavily", "exa"] }, {}, auth, signal, (k, key) => {
      if (k === "tavily") return fixture(["working"])(k, key);
      throw Error("auth failure " + secret);
    }),
    (e) => {
      assert.match(String(e), /Exa MCP failed to connect.*auth failure/);
      assert.doesNotMatch(String(e), /example-test-credential/);
      return true;
    },
  );
});
it("uses the same switch for built-in tools and discovery", async () => {
  const { listExtras } = createExtras();
  const s = state();
  const factory = fixture(["new_action"]);
  const available = async () => (await listExtras(s, {}, auth, signal, factory)).tools.map((t) => t.tool);
  assert.deepEqual(await available(), ["new_action", "web_find"]);
  s.config.paused = ["tavily"];
  assert.deepEqual(await available(), []);
  s.config.paused = [];
  assert.deepEqual(await available(), ["new_action", "web_find"]);
  s.configured = [];
  assert.deepEqual(await available(), []);
});
it("raises an MCP tool error once and removes the credential from the message", async () => {
  const { callExtra } = createExtras();
  const calls: unknown[] = [];
  await assert.rejects(
    callExtra(
      state(),
      { provider: "tavily", tool: "new_action", arguments: { query: "test" } },
      auth,
      signal,
      fixture(["new_action"], calls, true),
    ),
    (e) => {
      assert.match(String(e), /new_action failed.*fixture response/);
      assert.doesNotMatch(String(e), /example-test-credential/);
      return true;
    },
  );
  assert.equal(calls.length, 1);
});
it("discovers new MCP tools for Manage and blocks disabled names and aliases everywhere", async () => {
  const { listExtras, callExtra, inspectTools } = createExtras();
  const s = state(),
    calls: unknown[] = [];
  s.config.disabled = ["tavily:tool:new_action", "tavily:task:search", "tavily:task:find"];
  const factory = fixture(["new_action", "tavily-search", "other_action"], calls);
  assert.deepEqual(await inspectTools(s, "tavily", auth, signal, factory), ["new_action", "other_action"]);
  const list = await listExtras(s, { include_aliased: true }, auth, signal, factory);
  assert.deepEqual(
    list.tools.map((t) => t.tool),
    ["other_action"],
  );
  for (const tool of ["new_action", "tavily-search", "web_find"])
    await assert.rejects(
      callExtra(s, { provider: "tavily", tool, arguments: { query: "test" } }, auth, signal, factory),
    );
  assert.equal(calls.length, 0);
});

it("keeps unknown catalogs discoverable and treats filtered pages separately from the index", async () => {
  const s = state();
  s.config.disabled = ["tavily:task:find"];
  const index = createExtras();
  assert.equal(index.availability(s), "unknown");
  const results = await index.listExtras(
    s,
    { query: "nothing", offset: 10 },
    auth,
    signal,
    fixture(["custom"]),
  );
  assert.deepEqual(results.tools, []);
  assert.equal(index.availability(s), "available");
  s.config.disabled.push("tavily:tool:custom");
  assert.equal(index.availability(s), "empty");
  assert.equal(createExtras().availability(s), "unknown");
  s.config.disabled.pop();
  assert.equal(index.availability(s), "available");
  await index.inspectTools(s, "tavily", auth, signal, fixture([]));
  assert.equal(index.availability(s), "empty");
  s.config.disabled = [];
  assert.equal(index.availability(s), "available"); // web_find
  s.config.disabled = ["tavily:task:find"];
  s.configured.push("brave");
  s.config.disabled.push("brave:task:local", "brave:task:videos");
  assert.equal(index.availability(s), "unknown");
  s.config.paused = ["brave"];
  assert.equal(index.availability(s), "empty");
  await index.inspectTools(s, "tavily", auth, signal, fixture(["new_tool"]));
  assert.equal(index.availability(s), "available");
});
it("only keeps native aliases for additional options and respects current routing", async () => {
  const index = createExtras();
  const s = state();
  s.config.disabled = ["tavily:task:find"];
  const load = (properties: object) =>
    index.listExtras(s, {}, auth, signal, fixture(["tavily-search"], [], false, { ...schema, properties }));
  await load({ ...schema.properties, max_results: { type: "integer" } });
  assert.equal(index.availability(s), "empty");
  await index.inspectTools(
    s,
    "tavily",
    auth,
    signal,
    fixture(["tavily-search"], [], false, {
      ...schema,
      properties: { ...schema.properties, domains: { type: "array" } },
    }),
  );
  const list = await load({ ...schema.properties, domains: { type: "array" } });
  assert.equal(list.total, 0);
  assert.equal(index.availability(s), "available");
  s.config.mode = "strict"; // Exa is the strict default for Search
  assert.equal(index.availability(s), "empty");
  s.config.mode = "preferred";
  assert.equal(index.availability(s), "available");
  s.config.disabled.push("tavily:task:search");
  assert.equal(index.availability(s), "empty");
});
it("failed refreshes remove stale names, block calls and require a new refresh", async () => {
  const index = createExtras();
  const s = state();
  s.config.disabled = ["tavily:task:find"];
  await index.listExtras(s, {}, auth, signal, fixture(["custom"]));
  assert.equal(index.availability(s), "available");
  const success = index.status("tavily").lastDiscoveredAt;
  await assert.rejects(
    index.inspectTools(s, "tavily", auth, signal, () => {
      throw Error("offline");
    }),
    /offline/,
  );
  assert.equal(index.availability(s), "empty");
  assert.deepEqual(index.status("tavily").names, []);
  assert.equal(index.status("tavily").lastDiscoveredAt, success);
  const deny = () => {
    throw Error("unexpected network call");
  };
  await assert.rejects(index.listExtras(s, {}, auth, signal, deny), /offline/);
  await assert.rejects(
    index.callExtra(s, { provider: "tavily", tool: "custom", arguments: {} }, auth, signal, deny),
    /offline/,
  );
  assert.deepEqual(await index.inspectTools(s, "tavily", auth, signal, fixture(["new_tool"])), ["new_tool"]);
  assert.equal(index.availability(s), "available");
});
it("removes credentials from persisted metadata and rejects leaked schema keys", async () => {
  const index = createExtras();
  const s = state();
  const safe = await index.ensure(
    s,
    "tavily",
    auth,
    signal,
    fixture(["sample"], [], false, { ...schema, description: secret }),
  );
  assert.equal(safe.error, "");
  assert.ok(!JSON.stringify(safe).includes(secret));
  const rejected = await index.ensure(
    s,
    "tavily",
    auth,
    signal,
    fixture(["sample"], [], false, { ...schema, properties: { [secret]: { type: "string" } } }),
    true,
  );
  assert.match(rejected.error, /property name/);
  assert.ok(!JSON.stringify(rejected).includes(secret));
  assert.deepEqual(rejected.tools, []);
});
