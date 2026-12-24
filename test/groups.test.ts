import { it } from "node:test";
import assert from "node:assert/strict";
import { keys, tasks, type Info, type Request, type Settings } from "../contract.ts";
import { choices, defaults, eligible, groups, guidance, route, sections, validate } from "../routing.ts";
import { build, dispatch, parse } from "../services.ts";

function session(overrides: Settings["overrides"] = {}): Info {
  return {
    config: {
      ...defaults,
      settings: { defaults: defaults.settings.defaults, overrides },
    },
    configured: [...keys],
    revision: 0,
  };
}
const url = "https://example.org/";
it("keeps research guidance general and only suggests verification when page reading is available", () => {
  const info = session();
  info.config.note = "Prefer local sources.";
  const instructions = guidance(info);
  assert.match(instructions, /simple lookup.*primary source/);
  assert.match(instructions, /exceptions.*direct evidence.*uncertain/);
  assert.doesNotMatch(instructions, /seller terms|mandatory fees|runtime compatibility|versioned documentation/i);
  assert.ok(instructions.endsWith(info.config.note));
  assert.doesNotMatch(guidance(session({ fetch: "off" })), /simple lookup|direct evidence/);
});

it("groups all twelve actions once and resolves overrides before group defaults", () => {
  const info = session({ news: "tavily", fetch: "exa" });
  assert.deepEqual(
    groups.flatMap((g) => sections[g].items),
    [...tasks],
  );
  assert.equal(route(info, "news"), "tavily");
  assert.equal(route(info, "fetch"), "exa");
  assert.equal(eligible(info, "find")[0], "firecrawl");
  assert.deepEqual(eligible(info, "videos"), ["brave"]);
  assert.equal(eligible(info, "images")[0], "brave");
  assert.equal(eligible(info, "extract")[0], "firecrawl");
  assert.match(guidance(info), /Prefer Tavily for news/);
  info.config.paused = ["tavily"];
  assert.throws(() => route(info, "news"), /Tavily is paused/);
  info.config.mode = "strict";
  assert.throws(() => route(info, "news", "firecrawl"));
  info.config.mode = "auto";
  assert.throws(() => route(info, "fetch"), /Select one provider/);
  assert.equal(route(info, "news", "firecrawl"), "firecrawl");
  assert.throws(() => validate(session({ screenshot: "brave" }).config));
});
it("blocks disabled features, including the fetch alias", async () => {
  const info = session({ find: "off", research: "off" });
  for (const mode of ["preferred", "strict", "auto"] as const) {
    info.config.mode = mode;
    assert.throws(() => route(info, "research", "tavily"));
    await assert.rejects(
      dispatch(
        info,
        { task: "fetch", value: url, find: "abc" },
        async () => {
          throw Error("unexpected call");
        },
        new AbortController().signal,
      ),
      /disabled/,
    );
  }
});
it("builds a request for every eligible service and rejects unsupported pairs", () => {
  for (const t of tasks)
    for (const k of keys.filter((k) => k !== "codex")) {
      const run = () => build(k, "test", { task: t, value: url, prompt: "Give the title", find: "test" });
      if (choices[t].includes(k)) assert.match(run()[0], /^https:/);
      else assert.throws(run);
    }
});
it("parses the new search and reading formats", () => {
  const base = { value: url };
  assert.match(build("brave", "test", { value: "rivers", task: "videos" })[0], /videos\/search/);
  assert.equal(
    parse(
      "brave",
      { ...base, task: "local" },
      { locations: { results: [{ title: "Library", address: { addressLocality: "Vilnius" } }] } },
    )[0].text,
    "Vilnius",
  );
  assert.equal(
    parse("firecrawl", { ...base, task: "screenshot" }, { data: { screenshot: url } })[0].image,
    url,
  );
  assert.equal(
    parse("firecrawl", { ...base, task: "extract" }, { data: { json: { year: 2026 } } })[0].text,
    '{"year":2026}',
  );
  assert.equal(
    parse("tavily", { ...base, task: "crawl" }, { results: [{ url, raw_content: "Test" }] })[0].text,
    "Test",
  );
});
it("polls only the service's own endpoints for a crawl or a research report", async () => {
  async function simulate(req: Request, responses: unknown[]) {
    const calls: string[] = [];
    const result = await dispatch(
      session(),
      req,
      async (_, fn) => fn("test"),
      new AbortController().signal,
      async (input) => {
        calls.push(String(input));
        return Response.json(responses.shift());
      },
    );
    return { result, calls };
  }
  const crawl = await simulate({ task: "crawl", provider: "firecrawl", value: url }, [
    { id: "job-1", url: "https://other.example.org" },
    { status: "completed", data: [{ metadata: { sourceURL: url }, markdown: "page one" }] },
  ]);
  assert.equal(crawl.calls[1], "https://api.firecrawl.dev/v2/crawl/job-1");
  assert.equal(crawl.result.results[0].text, "page one");
  const research = await simulate({ task: "research", value: "test" }, [
    { request_id: "job" },
    { status: "completed", content: "Report", sources: [{ url }] },
  ]);
  assert.equal(research.result.report, "Report");
  assert.equal(research.calls[1], "https://api.tavily.com/research/job");
  assert.equal(research.result.results[0].url, url);
  const exa = await simulate({ task: "research", value: "test", provider: "exa" }, [
    { results: [{ url }], output: { content: "Cited answer" } },
  ]);
  assert.equal(exa.result.report, "Cited answer");
  await assert.rejects(
    simulate({ task: "research", value: "test" }, [{ request_id: "../../invalid" }]),
    /did not accept/,
  );
});
