import { it } from "node:test";
import assert from "node:assert/strict";
import { codexCatalog, pickModel, sessionSearch, type Login } from "../codex.ts";
import { defaults, eligible, route } from "../routing.ts";
import { createExtras } from "../extras.ts";
import type { Info } from "../contract.ts";
const { listExtras } = createExtras();
const signal = new AbortController().signal;
const state = (): Info => ({
  config: { ...structuredClone(defaults), codex: { connection: "workspace-a", model: "", mode: "live" } },
  configured: ["codex", "exa"],
  revision: 1,
});
const token =
  "test." +
  Buffer.from(
    JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "demo-account" } }),
  ).toString("base64url") +
  ".test";
const account: Login = { token, models: ["small", "default"], baseUrl: "https://chatgpt.com/backend-api" };
const models = [
  { slug: "hidden", visibility: "hide", priority: 0 },
  { slug: "small", priority: 9 },
  { slug: "default", priority: 1 },
];
const login = async (name: string) => {
  assert.equal(name, "workspace-a");
  return account;
};
const request = { task: "search", value: "Pi models", provider: "codex" } as const;
it("selects visible Codex defaults and never silently replaces a pinned model", () => {
  assert.equal(pickModel({ models }, ""), "default");
  assert.equal(pickModel({ models: [...models, { slug: "flag", is_default: true }] }, ""), "flag");
  assert.equal(pickModel({ models }, "small"), "small");
  assert.throws(() => pickModel({ models }, "missing"), /Pinned/);
  assert.throws(() => pickModel({ models }, "hidden"), /Pinned/);
  assert.throws(() => pickModel({ models: [{ slug: "random" }] }, ""), /unique/);
});
it("direct search, open, find, image and extra requests use one session without a model turn", async () => {
  const s = state(),
    sent: Record<string, any>[] = [];
  const codex = sessionSearch(async (url, init) => {
    assert.equal(init?.redirect, "error");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), "Bearer " + token);
    assert.equal(headers.get("chatgpt-account-id"), "demo-account");
    if (init?.method === "GET") {
      assert.match(String(url), /^https:\/\/chatgpt.com\/backend-api\/codex\/models\?/);
      return Response.json({ models });
    }
    assert.equal(String(url), "https://chatgpt.com/backend-api/codex/alpha/search");
    const body = JSON.parse(String(init?.body));
    sent.push(body);
    return Response.json({
      output: "Result " + token,
      results: [{ url: "https://example.org", ref_id: "turn0search0", title: "Example" }],
    });
  });
  const out = await codex.request(s, request, login, signal);
  assert.equal(out.report, "Result [redacted]");
  assert.match(out.results[0].text, /turn0search0/);
  await codex.request(s, { ...request, task: "fetch", value: "turn0search0" }, login, signal);
  await codex.request(
    s,
    { ...request, task: "fetch", value: "https://example.org", find: "hello" },
    login,
    signal,
  );
  await codex.request(s, { ...request, task: "images" }, login, signal);
  await codex.extra(
    s,
    { provider: "codex", tool: "click", arguments: { ref_id: "turn0search0", id: 2 } },
    login,
    signal,
  );
  assert.deepEqual(
    sent.map((x) => Object.keys(x.commands)[0]),
    ["search_query", "open", "find", "image_query", "click"],
  );
  assert.equal(new Set(sent.map((x) => x.id)).size, 1);
  assert.ok(sent.every((x) => x.model === "default" && x.settings.external_web_access === true && !x.tools));
  s.config.codex.mode = "cached";
  s.config.codex.model = "small";
  await codex.request(s, request, login, signal);
  assert.notEqual(sent[5].id, sent[0].id);
  assert.equal(sent[5].model, "small");
  assert.equal(sent[5].settings.external_web_access, false);
  s.config.codex.mode = "indexed";
  await codex.request(s, request, login, signal);
  assert.equal(sent[6].settings.external_web_access, "indexed");
});
it("rejects foreign login destinations, missing pins, revoked access, and the first service error", async () => {
  let urls: string[] = [];
  const client = sessionSearch(async (url, init) => {
    urls.push(String(url));
    return init?.method === "GET" ? Response.json({ models }) : new Response(null, { status: 429 });
  });
  const s = state();
  await assert.rejects(
    client.request(s, request, async () => ({ ...account, baseUrl: "https://example.org" }), signal),
    /official/,
  );
  assert.equal(urls.length, 0);
  s.config.codex.model = "deleted";
  await assert.rejects(client.request(s, request, login, signal), /Pinned/);
  assert.equal(urls.length, 1);
  s.config.codex.model = "";
  await assert.rejects(
    client.request(
      s,
      request,
      async () => ({
        ...account,
        check() {
          if (urls.length === 2) throw Error("revoked");
        },
      }),
      signal,
    ),
    /revoked/,
  );
  assert.equal(urls.length, 2);
  await assert.rejects(client.request(s, request, login, signal), /429/);
  assert.equal(urls.filter((u) => u.includes("alpha/search")).length, 1);
});
it("blocks disabled commands through common and native calls before requesting authorization", async () => {
  const s = state();
  s.config.disabled = ["codex:task:search", "codex:tool:weather"];
  const client = sessionSearch();
  let calls = 0;
  const deny = async () => {
    calls++;
    throw Error("should never call");
  };
  assert.deepEqual(eligible(s, "search"), ["exa"]);
  assert.throws(() => route(s, "search", "codex"), /disabled/);
  const plain = await listExtras(s, { provider: "codex" }, deny, signal);
  assert.ok(plain.tools.length > 0 && plain.tools.every((t) => !t.alias));
  const full = codexCatalog(s, true).map((t) => t.tool);
  assert.ok(
    full.includes("find") &&
      !full.includes("weather") &&
      !full.includes("search_query") &&
      !full.includes("literature_search_query"),
  );
  for (const tool of ["weather", "search_query", "invented", "__proto__"])
    await assert.rejects(
      client.extra(s, { provider: "codex", tool, arguments: {} }, deny, signal),
      /disabled/,
    );
  s.config.mode = "strict";
  await assert.rejects(client.request(s, request, deny, signal), /Strict/);
  assert.equal(calls, 0);
});

it("knows the Codex extra command set immediately and ignores duplicate native aliases", () => {
  const s = state();
  const { availability } = createExtras();
  s.configured = ["codex"];
  assert.equal(availability(s), "available");
  s.config.disabled = codexCatalog(s).map((t) => "codex:tool:" + t.tool);
  assert.ok(codexCatalog(s, true).length > 0);
  assert.equal(availability(s), "empty");
  s.config.disabled = s.config.disabled.filter((id) => id !== "codex:tool:weather");
  assert.equal(availability(s), "available");
  s.config.paused = ["codex"];
  assert.equal(availability(s), "empty");
});
