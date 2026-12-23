export const apiKeys = ["exa", "tavily", "brave", "firecrawl"] as const;
export const tasks = [
  "search",
  "news",
  "images",
  "videos",
  "local",
  "fetch",
  "find",
  "extract",
  "screenshot",
  "map",
  "crawl",
  "research",
] as const;
export const keys = ["codex", ...apiKeys] as const;
export const common = ["search", "fetch", "news", "images", "map", "crawl", "research"] as const;
export const extraCommands = [
  "click",
  "screenshot",
  "literature_search_query",
  "weather",
  "finance",
  "sports",
  "time",
] as const;
export type ApiKey = (typeof apiKeys)[number];
