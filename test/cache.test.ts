import { it } from "node:test";
import assert from "node:assert/strict";
import { catalogCache, day, memoryCatalogs, type Tool } from "../cache.ts";

const tools: Tool[] = [{ name: "sample", inputSchema: { type: "object" } }];
it("refreshes on first use at 24 hours, once per provider and workspace", async () => {
  let now = 100,
    loads = 0;
  const discover = async () => {
    loads++;
    return tools;
  };
  const cache = catalogCache(memoryCatalogs(), () => now);
  const other = catalogCache(memoryCatalogs(), () => now);
  await cache.get("exa", discover);
  now += day - 1;
  await cache.get("exa", discover);
  assert.equal(loads, 1);
  now++;
  assert.equal(loads, 1);
  const results = await Promise.all([cache.get("exa", discover), cache.get("exa", discover)]);
  assert.equal(loads, 2);
  assert.equal(results[0].lastDiscoveredAt, now);
  assert.equal(results[0], results[1]);
  await cache.get("brave", discover);
  await other.get("exa", discover);
  assert.equal(loads, 4);
  now += day * 8;
  assert.equal(loads, 4);
  await cache.get("exa", discover);
  assert.equal(loads, 5);
});
it("never serves stale tools after failure and honors manual refresh", async () => {
  let now = 10;
  const store = memoryCatalogs();
  const cache = catalogCache(store, () => now);
  const discover = async () => tools;
  const fail = async () => {
    throw Error("Unavailable");
  };
  await cache.get("exa", discover);
  now += day;
  const failed = await cache.get("exa", fail);
  assert.deepEqual(failed, { lastDiscoveredAt: 10, checkedAt: now, error: "Unavailable", tools: [] });
  const restarted = catalogCache(store, () => now);
  assert.equal(await restarted.get("exa", discover), failed);
  assert.deepEqual((await restarted.get("exa", discover, true)).tools, tools);
  await restarted.get("exa", fail, true);
  now += day;
  assert.equal((await restarted.get("exa", discover)).error, "");
});
it("discards a late response from a replaced credential", async () => {
  const store = memoryCatalogs();
  let binding = "old";
  store.binding = () => binding;
  const cache = catalogCache(store);
  const pending = Promise.withResolvers<Tool[]>();
  const old = cache.get("exa", () => pending.promise);
  await Promise.resolve();
  binding = "new";
  const current = await cache.get("exa", async () => tools);
  pending.resolve([]);
  await assert.rejects(old, /changed/);
  assert.equal(cache.read("exa"), current);
});
