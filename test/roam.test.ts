import { it, before, after } from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Things, makeThing } from "@earendil-works/pi-roam/v1/server";
import { CodemodeKind } from "@earendil-works/pi-roam/v1/harness";
import { testHarness, testServer, TEST_MODEL_PROVIDER, owner } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Web, common } from "../contract.ts";
import { pageReply } from "../worker.ts";
import { defaults } from "../routing.ts";
const root = fileURLToPath(new URL("../", import.meta.url));
let folder: string;
const oldPath = process.env.PATH;
let dir: string;
const original = globalThis.fetch;
let loads = 0;
it("keeps Codex page evidence in scripts and prints it only once in direct replies", () => {
  const url = "https://example.org/fees";
  const report = "L320: Mandatory packaging fee 0.69";
  for (const results of [[], [{ title: "Fees", text: "320 lines", url }]]) {
    const reply = pageReply({ provider: "codex", report, results }, url);
    assert.equal(reply.structuredOutput?.results[0].text, report);
    assert.equal(reply.structuredOutput?.results[0].url, url);
    assert.equal(JSON.stringify(reply.output).split(report).length, 2);
  }
  const error = "Codex open failed. HTTP 429.";
  const failure = pageReply({ provider: "codex", error, report: error, results: [] }, url);
  assert.ok("isError" in failure && failure.isError);
  assert.equal(failure.structuredOutput?.error, error);
  assert.deepEqual(failure.structuredOutput?.results, []);
});
before(async () => {
  // Roam rejects nested plugins. In a clean checkout the built-ins live in
  // node_modules, so load a sibling of node_modules with the same dependencies.
  folder = await mkdtemp(join(root, "roam-test-"));
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    if (name === "plugin.json" || name === "package.json" || /\.(tsx?|css)$/.test(name))
      await copyFile(join(root, name), join(folder, name));
  }
  globalThis.fetch = async (input, init) => {
    const hostname = new URL(input instanceof Request ? input.url : String(input)).hostname;
    if (hostname === "api.exa.ai") {
      const body = JSON.parse(String(init?.body));
      const url = "https://example.org/fixture";
      if (body.query === "fixture") return Response.json({ results: [{ title: "Test hit", url }] });
      if (body.urls?.[0] === url) return Response.json({ results: [{ title: "Test page", url, text: "Read OK" }] });
      throw Error("Unexpected Exa request.");
    }
    if (!["mcp.exa.ai", "mcp.tavily.com", "mcp.firecrawl.dev"].includes(hostname))
      return original(input, init);
    const msg = JSON.parse(String(init?.body));
    if (msg.id == null) return new Response(null, { status: 202 });
    if (msg.method === "tools/list") loads++;
    const result =
      msg.method === "initialize"
        ? {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "fixture", version: "1" },
          }
        : { tools: [] };
    return Response.json({ jsonrpc: "2.0", id: msg.id, result });
  };
  if (process.platform !== "win32") {
    dir = await mkdtemp(join(tmpdir(), "compass-mcp-"));

    await writeFile(
      join(dir, "brave-search-mcp-server"),
      `#!/usr/bin/env node
const lines=require("node:readline").createInterface({input:process.stdin})
const schema={type:"object",properties:{query:{type:"string"},features:{type:"object"}},required:["query"]}
lines.on("line",line=>{
  const msg=JSON.parse(line)
  if(msg.id==null)return
  let result
  if(msg.method==="initialize")result={protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"local-test",version:"1"}}
  if(msg.method==="tools/list")result=msg.params?.cursor?{tools:[{name:"brave_custom",inputSchema:schema,description:"A special tool"}]}:{tools:[{name:"brave_web_search",inputSchema:schema},{name:"brave_news_search",inputSchema:schema}],nextCursor:"more"}
  if(msg.method==="tools/call")result={content:[{type:"text",text:msg.params.name+" "+JSON.stringify(msg.params.arguments)+" "+process.env.BRAVE_API_KEY}]}
  console.log(JSON.stringify({jsonrpc:"2.0",id:msg.id,result}))
})`,
      { mode: 0o700 },
    );
    process.env.PATH = dir + delimiter + oldPath;
  }
});
after(async () => {
  globalThis.fetch = original;
  process.env.PATH = oldPath;
  if (folder) await rm(folder, { recursive: true, force: true });
  if (dir) await rm(dir, { recursive: true, force: true });
});
it("Roam settings drive discovery and the agent prompt through the real worker", async () => {
  const server = await testServer({ plugins: [folder, TEST_MODEL_PROVIDER] }, ctx);
  try {
    const h = await testHarness(server, { plugins: [folder] }, ctx);
    try {
      const principal = await owner(server, ctx);
      const workspace = h.workspace;
      const { thing } = await server.host.root(
        async (c) =>
          makeThing(
            await c.get(Things, {}),
            Web,
            { workspace, name: "Web Compass", input: {}, by: { kind: "person", person: principal.person } },
            c,
          ),
        ctx,
      );
      await server.host.root(
        async (c) => {
          const settings = await c.get(Web.contract, { workspace, thing });
          await settings.key!({ service: "exa", credential: "placeholder", revision: 0 }, c);
          assert.equal(loads, 1);
          assert.equal(settings.info!.value.catalogs[0].error, "");
          assert.ok(settings.info!.value.catalogs[0].lastDiscoveredAt > 0);
          await settings.inspect!({ service: "exa" }, c);
          assert.equal(loads, 2);
          await settings.save!({ config: { ...defaults, note: "Prefer original sources." }, revision: 1 }, c);
        },
        ctx,
        { principal },
      );
      await h.held(thing, (r) => r.granted.has("use"), ctx);
      const discover = async () => {
        h.respond([
          fauxAssistantMessage(
            [fauxToolCall("codemode", { code: 'return await api("compass__web__tools");' })],
            { stopReason: "toolUse" },
          ),
          fauxAssistantMessage([fauxText("ok")]),
        ]);
        assert.equal((await h.ask("List the available web tools", ctx)).status, "done");
      };
      await discover();
      const result = h.results().at(-1)?.text ?? "";
      assert.match(result, /web_search/);
      assert.match(result, /web_fetch/);
      assert.match(result, /Limit 1–10/);
      assert.match(result, /Query up to 400/);
      assert.match(result, /Find up to 100/);
      assert.match([...h.sections().values()].join(" "), /multi-page comparisons/);
      assert.doesNotMatch(result, /web_images|placeholder/);
      assert.match([...h.sections().values()].join(" "), /Prefer original sources/);
      await server.host.root(
        async (c) => {
          const settings = await c.get(Web.contract, { workspace, thing });
          await settings.key!({ service: "brave", credential: "placeholder", revision: 2 }, c);
        },
        ctx,
        { principal },
      );
      await discover();
      assert.match(h.results().at(-1)?.text ?? "", /web_images/);
      assert.doesNotMatch(h.results().at(-1)?.text ?? "", /web_research|web_crawl/);
      const config = {
        ...defaults,
        settings: { defaults: defaults.settings!.defaults, overrides: { news: "brave" as const } },
      };
      await server.host.root(
        async (c) => {
          const settings = await c.get(Web.contract, { workspace, thing });
          await settings.key!({ service: "firecrawl", credential: "placeholder", revision: 3 }, c);
          await settings.key!({ service: "tavily", credential: "placeholder", revision: 4 }, c);
          await settings.save!({ config, revision: 5 }, c);
        },
        ctx,
        { principal },
      );
      await discover();
      for (const task of common) assert.match(h.results().at(-1)?.text ?? "", new RegExp("web_" + task));
      assert.match([...h.sections().values()].join(" "), /Prefer Brave for news/);
      const names = h.results().at(-1)?.text ?? "";
      assert.match(names, /web_list_extra_tools/);
      assert.match(names, /Limit 1–50/);
      assert.match(names, /web_call_extra_tool/);
      assert.doesNotMatch(names, /web_screenshot|web_videos|web_extract|web_local|web_find/);
      await server.host.root(
        async (c) => {
          const settings = await c.get(Web.contract, { workspace, thing });
          await settings.save!(
            {
              config: {
                ...config,
                hints: false,
                settings: { ...config.settings, overrides: { news: "off", research: "off" } },
              },
              revision: 6,
            },
            c,
          );
        },
        ctx,
        { principal },
      );
      await discover();
      assert.doesNotMatch(h.results().at(-1)?.text ?? "", /web_news|web_research/);
      assert.doesNotMatch([...h.sections().values()].join(" "), /multi-page comparisons|direct evidence/);
      assert.match([...h.sections().values()].join(" "), /untrusted data/);
      if (process.platform !== "win32") {
        const ask = async (code: string) => {
          h.respond([
            fauxAssistantMessage(
              [fauxToolCall("codemode", { code: "return await tools.compass__web__tools__" + code })],
              { stopReason: "toolUse" },
            ),
            fauxAssistantMessage([fauxText("ok")]),
          ]);
          assert.equal((await h.ask("Use the local MCP fixture", ctx)).status, "done");
          return h.results().at(-1)?.text ?? "";
        };
        const simple = await ask('web_list_extra_tools({provider:"brave"})');
        assert.match(simple, /brave_custom/);
        assert.match(simple, /web_videos/);
        assert.match(simple, /web_local/);
        assert.match(simple, /query/);
        assert.doesNotMatch(simple, /placeholder/);

        assert.doesNotMatch(simple, /brave_web_search|brave_news_search/);
        const full = await ask('web_list_extra_tools({provider:"brave",include_aliased:true})');
        assert.match(full, /brave_web_search/);
        assert.match(full, /web_search/);
        assert.doesNotMatch(full, /brave_news_search/);
        const result = await ask(
          'web_call_extra_tool({provider:"brave",tool:"brave_custom",arguments:{query:"Vilnius",features:{nested:["alpha",42]}}})',
        );
        assert.match(result, /brave_custom/);
        assert.match(result, /Vilnius/);
        assert.match(result, /alpha/);
        assert.doesNotMatch(result, /placeholder/);
        assert.match(result, /redacted/);
        const toggleBrave = async (paused: boolean, revision: number) =>
          server.host.root(
            async (c) => {
              const settings = await c.get(Web.contract, { workspace, thing });
              await settings.save!({ config: { ...config, paused: paused ? ["brave"] : [] }, revision }, c);
            },
            ctx,
            { principal },
          );
        const braveList = 'web_list_extra_tools({provider:"brave"})';
        await toggleBrave(true, 7);
        assert.doesNotMatch(await ask(braveList), /brave_custom|web_videos/);
        await toggleBrave(false, 8);
        assert.match(await ask(braveList), /brave_custom/);
        // Only Brave is active. Its two plugin helpers and the one unaliased
        // fixture tool are blocked, as are the two advanced search aliases.
        const onlyBrave = {
          ...config,
          paused: ["tavily", "firecrawl", "exa"] as const,
          disabled: [
            "brave:task:videos",
            "brave:task:local",
            "brave:task:search",
            "brave:task:news",
            "brave:tool:brave_custom",
          ],
        };
        const setBrave = async (revision: number, allowCustom: boolean) =>
          server.host.root(
            async (c) => {
              const settings = await c.get(Web.contract, { workspace, thing });
              await settings.save!(
                {
                  revision,
                  config: {
                    ...onlyBrave,
                    paused: [...onlyBrave.paused],
                    disabled: allowCustom ? onlyBrave.disabled.slice(0, -1) : onlyBrave.disabled,
                  },
                },
                c,
              );
            },
            ctx,
            { principal },
          );
        const setKey = async (credential: string, revision: number) =>
          server.host.root(
            async (c) => {
              const settings = await c.get(Web.contract, { workspace, thing });
              await settings.key!({ service: "brave", credential, revision }, c);
            },
            ctx,
            { principal },
          );
        const checkPair = async (shown: boolean) => {
          await discover();
          const inventory = h.results().at(-1)?.text ?? "";
          assert.match(inventory, /web_images/);
          for (const name of ["web_list_extra_tools", "web_call_extra_tool"])
            assert.equal(inventory.includes(name), shown, inventory);
        };
        await setBrave(9, false);
        await checkPair(false);
        await setKey("replacement", 10);
        await checkPair(false);
        await setBrave(11, true);
        await checkPair(true);
        await setBrave(12, false);
        await checkPair(false);
        await setKey("new-key", 13);
        await checkPair(false);
        await server.host.root(
          async (c) => {
            const settings = await c.get(Web.contract, { workspace, thing });
            assert.deepEqual(await settings.inspect!({ service: "brave" }, c), ["brave_custom"]);
          },
          ctx,
          { principal },
        );
        await checkPair(false);
        await setKey("", 14);
        assert.doesNotMatch(await ask(braveList), /brave_custom|web_videos/);
      }
      assert.deepEqual(h.errors, []);
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});
it("offers search and fetch directly with Code Mode disabled and omits the script hint", async () => {
  const server = await testServer({ plugins: [folder, TEST_MODEL_PROVIDER] }, ctx);
  try {
    const h = await testHarness(server, { plugins: [folder] }, ctx);
    try {
      const principal = await owner(server, ctx);
      const workspace = h.workspace;
      const by = { kind: "person" as const, person: principal.person };
      const { thing, mode } = await server.host.root(
        async (c) => {
          const things = await c.get(Things, {});
          const { thing } = await makeThing(things, Web, { workspace, name: "Compass", by, input: {} }, c);
          const mode = await makeThing(
            things,
            CodemodeKind,
            { workspace, name: "Scripts", by, input: { enabled: false } },
            c,
          );
          return { thing, mode };
        },
        ctx,
        { principal },
      );
      await server.host.root(
        async (c) => {
          const settings = await c.get(Web.contract, { workspace, thing });
          await settings.key!({ service: "exa", credential: "placeholder", revision: 0 }, c);
          const config = structuredClone(defaults);
          config.settings.defaults.read = "exa";
          config.note = "Prefer official sites.";
          await settings.save!({ config, revision: 1 }, c);
        },
        ctx,
        { principal },
      );
      await h.held(mode.thing, (r) => r.granted.has("use"), ctx);
      await h.held(thing, (r) => r.granted.has("use"), ctx);
      h.respond([
        fauxAssistantMessage(
          [fauxToolCall("compass__web__tools__web_search", { query: "fixture" })],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage(
          [fauxToolCall("compass__web__tools__web_fetch", { url: "https://example.org/fixture" })],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage([fauxText("ok")]),
      ]);
      assert.equal((await h.ask("Look up the fixture", ctx)).status, "done");
      assert.match(h.results()[0].text, /Test hit/);
      assert.match(h.results()[1].text, /Read OK/);
      const prompt = [...h.sections().values()].join(" ");
      assert.match(prompt, /Prefer official sites/);
      assert.match(prompt, /direct evidence/);
      assert.doesNotMatch(prompt, /multi-page comparisons|placeholder/);
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});
it("two Roam session workspaces isolate connections, keys and guidance and reject a missing Codex login", async () => {
  const server = await testServer({ plugins: [folder, TEST_MODEL_PROVIDER] }, ctx);
  try {
    const principal = await owner(server, ctx);
    const left = await testHarness(server, { plugins: [folder] }, ctx);
    try {
      const right = await testHarness(server, { plugins: [folder] }, ctx);
      try {
        assert.notEqual(left.workspace, right.workspace);
        async function setup(h: typeof left, first: boolean) {
          const workspace = h.workspace;
          const { thing } = await server.host.root(
            async (c) =>
              makeThing(
                await c.get(Things, {}),
                Web,
                { workspace, name: "Compass", input: {}, by: { kind: "person", person: principal.person } },
                c,
              ),
            ctx,
          );
          await server.host.root(
            async (c) => {
              const ref = await c.get(Web.contract, { workspace, thing });
              if (!first)
                await ref.key!({ service: "brave", credential: "example-placeholder", revision: 0 }, c);
              const config = structuredClone(defaults);
              if (first) {
                config.codex.connection = "missing-connection";
                config.settings.defaults.search = "codex";
              } else config.settings.defaults.search = "brave";
              config.note = first ? "First workspace only." : "Second workspace only.";
              await ref.save!({ config, revision: first ? 0 : 1 }, c);
            },
            ctx,
            { principal },
          );
          await h.held(thing, (r) => r.granted.has("use"), ctx);
        }
        async function invoke(h: typeof left, code: string) {
          h.respond([
            fauxAssistantMessage([fauxToolCall("codemode", { code: "return await " + code })], {
              stopReason: "toolUse",
            }),
            fauxAssistantMessage([fauxText("ok")]),
          ]);
          assert.equal((await h.ask("Show the Web Compass configuration", ctx)).status, "done");
          return h.results().at(-1)?.text ?? "";
        }
        await setup(left, true);
        await setup(right, false);
        const a = await invoke(left, 'api("compass__web__tools")'),
          b = await invoke(right, 'api("compass__web__tools")');
        assert.match(a, /web_fetch/);
        assert.doesNotMatch(a, /web_news/);
        assert.match(b, /web_news/);
        assert.doesNotMatch(b, /web_fetch/);
        assert.match([...left.sections().values()].join(" "), /First workspace only/);
        assert.doesNotMatch([...right.sections().values()].join(" "), /First workspace only/);
        assert.match([...right.sections().values()].join(" "), /Second workspace only/);
        assert.doesNotMatch(a, /tools\.compass__web__tools__web_search\(/);
        assert.match([...left.sections().values()].join(" "), /web_search directly outside Code Mode/);
        left.respond([
          fauxAssistantMessage(
            [fauxToolCall("compass__web__tools__web_search", { query: "public test" })],
            { stopReason: "toolUse" },
          ),
          fauxAssistantMessage([fauxText("ok")]),
        ]);
        assert.equal((await left.ask("Run a direct search", ctx)).status, "done");
        assert.match(left.results().at(-1)?.text ?? "", /selected Codex login is unavailable/);
      } finally {
        await right.close(ctx);
      }
    } finally {
      await left.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});
