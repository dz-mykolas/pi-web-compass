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
  assert.equal(pickModel({ models }, "", "small"), "small");
  assert.equal(pickModel({ models }, "default", "small"), "default");
  assert.throws(() => pickModel({ models }, "", "hidden"), /Current chat/);
  assert.throws(() => pickModel({ models }, "missing"), /Pinned/);
  assert.throws(() => pickModel({ models }, "hidden"), /Pinned/);
  assert.throws(() => pickModel({ models: [{ slug: "random" }] }, ""), /unique/);
});
it("follows the calling model per command, including extras, and keeps a pin authoritative", async () => {
  const sent: {model: string; id: string}[] = [];
  const s = state();
  const client = sessionSearch(async (_, init) => {
    if (init?.method === "GET") return Response.json({ models });
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ output: "ok", results: [] });
  });
  const codexChat = async () => ({ ...account, chatModel: "small" });
  await client.request(s, request, codexChat, signal);
  await client.extra(s, { provider: "codex", tool: "click", arguments: { ref_id: "turn0search0", id: 2 } }, codexChat, signal);
  await client.request(s, request, login, signal);
  s.config.codex.model = "default";
  await client.request(s, request, codexChat, signal);
  assert.deepEqual(sent.map((r) => r.model), ["small", "small", "default", "default"]);
  assert.equal(sent[0].id, sent[1].id);
  assert.notEqual(sent[1].id, sent[2].id);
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
it("shares only an in-flight Codex catalog and keeps model checks per request", async () => {
  const s = state();
  let catalogs = 0;
  const commands: string[] = [];
  const client = sessionSearch(async (_, init) => {
    if (init?.method === "GET") {
      catalogs++;
      return Response.json({ models });
    }
    commands.push(JSON.parse(String(init?.body)).commands.search_query[0].q);
    return Response.json({ output: "ok" });
  });
  const calls = Array.from({ length: 6 }, (_, i) =>
    client.request(s, { ...request, value: String(i) }, login, signal),
  );
  const restricted = client.request(s, request, async () => ({ ...account, models: [] }), signal);
  await Promise.all([...calls, assert.rejects(restricted, /unavailable in this session/)]);
  assert.equal(catalogs, 1);
  assert.deepEqual(commands.sort(), ["0", "1", "2", "3", "4", "5"]);
  await client.request(s, request, login, signal);
  assert.equal(catalogs, 2);
});

it("keeps successful sources when one Codex lookup fails and bounds parallel requests", async () => {
  let active = 0, peak = 0, posts = 0;
  const client = sessionSearch(async (_, init) => {
    if (init?.method === "GET") return Response.json({ models });
    const index = posts++;
    peak = Math.max(peak, ++active);
    await new Promise<void>((resolve) => setImmediate(resolve));
    active--;
    if (index === 1) return new Response("private response", { status: 500 });
    return Response.json({ output: "source " + index });
  });
  const answers = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    client.request(state(), { task: "fetch", value: "https://example.org/" + i, provider: "codex" }, login, signal),
  ));
  assert.equal(peak, 2);
  assert.equal(posts, 12);
  assert.deepEqual(answers[1], {
    provider: "codex", results: [], error: "Codex open failed. HTTP 500.", report: "Codex open failed. HTTP 500.",
  });
  assert.equal(answers.filter((a) => !a.error && a.report?.startsWith("source ")).length, 11);
});

it("reports an unavailable link alongside working Codex extra results", async () => {
  const client = sessionSearch(async (_, init) => {
    if (init?.method === "GET") return Response.json({ models });
    const [{ id }] = JSON.parse(String(init?.body)).commands.click;
    return id === 1 ? new Response(null, { status: 503 }) : Response.json({ output: "ok" });
  });
  const [failed, success] = await Promise.all([1, 2].map((id) =>
    client.extra(state(), { provider: "codex", tool: "click", arguments: { ref_id: "turn0view0", id } }, login, signal),
  ));
  assert.equal(failed.isError, true);
  assert.deepEqual(failed.result, { error: "Codex click failed. HTTP 503." });
  assert.equal(success.isError, false);
  assert.deepEqual(success.result, { output: "ok", results: [] });
});

it("cancels a queued request and rechecks access before using a released slot", async () => {
  const release = Promise.withResolvers<void>();
  const controller = new AbortController();
  let posts = 0, revoked = false;
  const client = sessionSearch(async (_, init) => {
    if (init?.method === "GET") return Response.json({ models });
    posts++;
    await release.promise;
    return Response.json({ output: "ok" });
  });
  const start = () => client.request(state(), request, login, signal);
  const first = [start(), start()];
  const cancel = assert.rejects(client.request(state(), request, login, controller.signal), { name: "AbortError" });
  const denied = assert.rejects(client.request(state(), request, async () => ({
    ...account, check() { if (revoked) throw Error("revoked"); },
  }), signal), /revoked/);
  const last = start();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(posts, 2);
  controller.abort();
  await cancel;
  revoked = true;
  release.resolve();
  await Promise.all([...first, denied, last]);
  assert.equal(posts, 3);
});

it("keeps successful pages in the same Promise.all when a sibling is unavailable", async () => {
  const statuses = [403, 404, 408, 410, 429, 503];
  const client = sessionSearch(async (_, init) => {
    if (init?.method === "GET") return Response.json({ models });
    const { open } = JSON.parse(String(init?.body)).commands;
    const status = Number(new URL(open[0].ref_id).pathname.slice(1));
    return status ? new Response(null, { status }) : Response.json({ output: "L30: mandatory fee" });
  });
  const answers = await Promise.all([...statuses, "fees"].map((id) =>
    client.request(state(), { ...request, task: "fetch", value: "https://example.org/" + id }, login, signal),
  ));
  for (const [i, status] of statuses.entries()) {
    assert.equal(answers[i].error, "Codex open failed. HTTP " + status + ".");
    assert.deepEqual(answers[i].results, []);
  }
  assert.equal(answers.at(-1)?.report, "L30: mandatory fee");
  await assert.rejects(client.request(state(), {
    ...request, task: "fetch", value: "https://example.org/401",
  }, login, signal), /HTTP 401/);
});

it("distinguishes blocked and malformed HTTP 200 replies from valid empty searches and quoted errors", async () => {
  const value = "https://example.org/page";
  const blocked = "URL " + value + " is not accessible via this tool.";
  const read = (data: object, task: "search" | "fetch" = "fetch") =>
    sessionSearch(async (_, init) => Response.json(init?.method === "GET" ? { models } : data))
      .request(state(), { ...request, task, value }, login, signal);
  for (const data of [
    { output: "Title\nSource: example\n" + blocked },
    { output: "Error fetching " + value },
    { output: "  " },
    { output: "test", results: {} },
  ]) {
    const answer = await read(data);
    assert.ok(answer.error);
    assert.deepEqual(answer.results, []);
  }
  assert.equal((await read({ output: "No matches", results: [] }, "search")).error, undefined);
  const output = "L1: Error documentation\nL2: " + blocked;
  const answer = await read({ output, results: [{ url: "bad" }, { url: value }] });
  assert.equal(answer.report, output);
  assert.equal(answer.results[0].url, undefined);
  assert.equal(answer.results[1].url, value);
});

it("does not turn a revoked grant into an ordinary unavailable page", async () => {
  let revoked = false;
  const client = sessionSearch(async (_, init) => {
    if (init?.method === "GET") return Response.json({ models });
    revoked = true;
    return new Response(null, { status: 403 });
  });
  await assert.rejects(client.request(
    state(),
    { ...request, task: "fetch", value: "https://example.org" },
    async () => ({ ...account, check() { if (revoked) throw Error("revoked"); } }),
    signal,
  ), /revoked/);
});

it("keeps authorization, search rate limits and catalog failures as hard errors", async () => {
  for (const status of [401, 403, 429, 500]) {
    const client = sessionSearch(async (_, init) =>
      init?.method === "GET" && status !== 500 ? Response.json({ models }) : new Response(null, { status }),
    );
    await assert.rejects(client.request(state(), request, login, signal), new RegExp("HTTP " + status));
  }
});

it("isolates pending catalogs across sessions, connections, credentials and revisions", async () => {
  let catalogs = 0;
  const transport: typeof fetch = async (_, init) => {
    if (init?.method !== "GET") return Response.json({ output: "ok" });
    catalogs++;
    return Response.json({ models });
  };
  const client = sessionSearch(transport);
  const other = state();
  other.config.codex.connection = "workspace-b";
  await Promise.all([
    client.request(state(), request, login, signal),
    sessionSearch(transport).request(state(), request, login, signal),
    client.request(other, request, async () => account, signal),
    client.request(state(), request, async () => ({ ...account, token: token + "2" }), signal),
    client.request({ ...state(), revision: 2 }, request, login, signal),
  ]);
  assert.equal(catalogs, 5);
});

it("lets one caller cancel without losing a sibling and aborts when everyone leaves", async () => {
  const s = state();
  const first = new AbortController();
  const last = new AbortController();
  const release = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  let posts = 0;
  const client = sessionSearch(async (_, init) => {
    if (init?.method !== "GET") {
      posts++;
      return Response.json({ output: "ok" });
    }
    signals.push(init.signal!);
    if (signals.length === 1) await release.promise;
    if (signals.length === 2) last.abort();
    return Response.json({ models });
  });
  const cancelled = client.request(s, request, login, first.signal);
  const sibling = client.request(s, request, login, signal);
  await new Promise<void>((resolve) => setImmediate(resolve));
  first.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);
  release.resolve();
  await sibling;
  await assert.rejects(client.request(s, request, login, last.signal), { name: "AbortError" });
  assert.equal(signals[1].aborted, true);
  assert.equal(posts, 1);
});

it("shares catalog failures and permits a fresh request after the error", async () => {
  let catalogs = 0;
  const client = sessionSearch(async (_, init) => {
    if (init?.method !== "GET") return Response.json({ output: "ok" });
    return ++catalogs === 1 ? new Response(null, { status: 429 }) : Response.json({ models });
  });
  const search = () => client.request(state(), request, login, signal);
  await Promise.all([assert.rejects(search(), /429/), assert.rejects(search(), /429/)]);
  assert.equal(catalogs, 1);
  await search();
  assert.equal(catalogs, 2);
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
