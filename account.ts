import type { Config } from "./contract.ts";

export const searchModeHelp = {
  live: "Codex can fetch current pages from the web.",
  indexed: "Codex can fetch live pages only for URLs in its search index.",
  cached: "Codex uses OpenAI’s stored index without fetching live pages.",
} as const;

// Only the initial setup may select a unique account. A missing saved ID
// must stay visible even when another account becomes the only choice.
export function initialAccount(saved: string, accounts: readonly { provider: string }[]) {
  return !saved && accounts.length === 1 ? accounts[0].provider : undefined;
}

export function selectAccount(current: Config["codex"], connection: string): Config["codex"] {
  return current.connection === connection ? current : { ...current, connection, model: "" };
}
