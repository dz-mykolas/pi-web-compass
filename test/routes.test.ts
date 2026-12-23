import { it } from "node:test";
import assert from "node:assert/strict";
import { keys, type Info, type Request } from "../contract.ts";
import { defaults, route } from "../routing.ts";
import { build, dispatch, parse, publicUrl } from "../services.ts";
const all: Info = { config: defaults, configured: [...keys], revision: 0 };
const req: Request = { task: "search", value: "Roam plugin" };
it("requires a single supported provider and never substitutes another service", () => {
  assert.equal(route(all, "images"), "brave");
  const s = { ...all, config: { ...defaults, paused: ["exa" as const] } };
  assert.throws(() => route(s, "search"), /Exa is paused/);
  assert.throws(() => route(s, "videos", "firecrawl"), /does not support/);
  assert.throws(() => route({ ...s, configured: ["brave"] }, "fetch"), /Firecrawl/);
  assert.equal(route(all, "search", "brave"), "brave");
  const strict: Info = { ...all, config: { ...all.config, mode: "strict" } };
  assert.throws(() => route(strict, "search", "brave"), /Strict mode/);
});
it("does not retry or reroute HTTP failures", async () => {
  for (const status of [401, 408, 429, 500, 503]) {
    const calls: string[] = [];
    await assert.rejects(
      dispatch(
        all,
        req,
        async (k, f) => {
          calls.push(k);
          return f("test");
        },
        new AbortController().signal,
        async () => new Response(null, { status }),
      ),
      new RegExp("Exa search failed.*" + status),
    );
    assert.deepEqual(calls, ["exa"]);
  }
});
it("stops a running job on the first failed status check", async () => {
  const s: Info = { ...all, config: { ...defaults, settings: { ...defaults.settings, overrides: {} } } };
  let count = 0;
  await assert.rejects(
    dispatch(
      s,
      { task: "research", value: "test" },
      async (k, f) => f("test"),
      new AbortController().signal,
      async () =>
        ++count === 1 ? Response.json({ request_id: "job" }) : new Response(null, { status: 503 }),
    ),
    /Tavily research failed.*503/,
  );
  assert.equal(count, 2);
});
it("uses service endpoints and filters URLs, maps, news and page matches", () => {
  for (const bad of [
    "https://localhost",
    "https://127.0.0.1",
    "file:///etc/hosts",
    "https://user:pw@example.org",
    "https://foo.local",
  ])
    assert.throws(() => publicUrl(bad));
  const url = "https://example.org/";
  const read: Request = { task: "fetch", value: url, find: "HELLO" };
  assert.equal(build("firecrawl", "k", read)[0], "https://api.firecrawl.dev/v2/scrape");
  assert.equal(parse("firecrawl", read, { data: { markdown: "hello world" } })[0].text, "hello world");
  assert.equal(parse("exa", req, { results: [{ url, highlights: ["one", "two"] }] })[0].text, "one two");
  assert.equal(
    parse("brave", { task: "news", value: "news" }, { results: [{ url, description: "news" }] })[0].text,
    "news",
  );
  assert.equal(
    parse("tavily", { task: "map", value: url }, { results: [url, "javascript:alert(1)"] }).length,
    1,
  );
});
it("rejects an error on a pending job even when the HTTP response is successful", async () => {
  const s: Info = { ...all, config: { ...defaults, settings: { ...defaults.settings, overrides: {} } } };
  let count = 0;
  await assert.rejects(
    dispatch(
      s,
      { task: "research", value: "test" },
      async (_, f) => f("test"),
      new AbortController().signal,
      async () =>
        Response.json(++count === 1 ? { request_id: "job" } : { status: "pending", error: "quota" }),
    ),
    /Tavily research failed.*reported an error/,
  );
  assert.equal(count, 2);
});
