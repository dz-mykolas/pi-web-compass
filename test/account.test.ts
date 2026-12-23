import { it } from "node:test";
import assert from "node:assert/strict";
import { initialAccount, selectAccount } from "../account.ts";
const a = { provider: "a" },
  b = { provider: "b" };
it("only selects a unique account at initial setup", () => {
  assert.equal(initialAccount("", []), undefined);
  assert.equal(initialAccount("", [a]), "a");
  assert.equal(initialAccount("", [a, b]), undefined);
});
it("never silently switches accounts when access changes", () => {
  assert.equal(initialAccount("a", [b]), undefined);
  assert.equal(initialAccount("a", []), undefined);
  assert.equal(initialAccount("a", [a, b]), undefined);
});
it("changing accounts clears only the account-specific model pin", () => {
  const config = { connection: "a", model: "pinned", mode: "indexed" } as const;
  assert.deepEqual(selectAccount(config, "a"), config);
  assert.deepEqual(selectAccount(config, "b"), { connection: "b", model: "", mode: "indexed" });
});
