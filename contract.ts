import {
  obj,
  method,
  arr,
  oneOf,
  str,
  bool,
  int,
  opt,
  admin,
  viewer,
  type Static,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { compass } from "./plugin.ts";
import { words } from "./messages.ts";
import { keys, apiKeys, tasks } from "./shared.ts";
export { keys, tasks, common } from "./shared.ts";
const Service = oneOf(...apiKeys);
export const Key = oneOf(...keys);
export type Key = Static<typeof Key>;
export type Task = (typeof tasks)[number];
const override = opt(oneOf("off", ...keys));
export const Settings = obj({
  defaults: obj({ search: Key, read: Key, explore: Key, research: Key }),
  overrides: obj({
    search: override,
    news: override,
    images: override,
    videos: override,
    local: override,
    fetch: override,
    find: override,
    extract: override,
    screenshot: override,
    map: override,
    crawl: override,
    research: override,
  }),
});
export type Settings = Static<typeof Settings>;
export const Config = obj({
  mode: oneOf("strict", "preferred", "auto"),
  hints: bool(),
  note: str({ max: 500 }),
  codex: obj({
    connection: str({ max: 200 }),
    model: str({ max: 200 }),
    mode: oneOf("cached", "indexed", "live"),
  }),
  disabled: arr(str({ max: 350 })),
  paused: arr(Key),
  settings: Settings,
});
export type Config = Static<typeof Config>;
const fields = { config: Config, configured: arr(Key), revision: int() };
export const Info = obj(fields);
const Discovery = obj({
  service: Service,
  checkedAt: int(),
  lastDiscoveredAt: int(),
  error: str(),
  names: arr(str()),
});
export const WorkspaceInfo = obj({
  ...fields,
  extras: oneOf("empty", "unknown", "available"),
  catalogs: arr(Discovery),
});
export type Info = Static<typeof Info>;
export const Hit = obj({ title: str(), url: opt(str()), text: str(), image: opt(str()) });
export const Answer = obj({ provider: Key, report: opt(str()), error: opt(str()), results: arr(Hit) });
export type Answer = Static<typeof Answer>;
const input = { provider: opt(oneOf("auto", ...keys)), limit: opt(int({ min: 1, max: 10 })) };
export const Query = obj({ ...input, query: str({ min: 1, max: 400 }) });
export const Address = obj({
  ...input,
  url: str({ min: 1, max: 2048 }),
  find: opt(str({ min: 1, max: 100 })),
});
const prompt = str({ min: 1, max: 500 });
export const Page = obj({ ...input, url: str({ min: 1, max: 2048 }) });
export const Request = obj({
  prompt: opt(prompt),
  ...input,
  task: oneOf(...tasks),
  value: str({ min: 1, max: 2048 }),
  find: opt(str({ min: 1, max: 100 })),
});
export type Request = Static<typeof Request>;

const dictionary = obj({}, { open: true });
export const ListExtras = obj({
  provider: opt(Key),
  include_aliased: opt(bool()),
  query: opt(str({ max: 160 })),
  offset: opt(int({ min: 0 })),
  limit: opt(int({ min: 1, max: 50 })),
});
export type ListExtras = Static<typeof ListExtras>;
export const Extra = obj({
  provider: Key,
  tool: str(),
  source: oneOf("plugin", "mcp", "codex"),
  description: str(),
  inputSchema: dictionary,
  alias: opt(str()),
  annotations: opt(dictionary),
});
export type Extra = Static<typeof Extra>;
export const Catalog = obj({
  tools: arr(Extra),
  total: int(),
  next_offset: opt(int()),
});
export type Catalog = Static<typeof Catalog>;
export const CallExtra = obj({ provider: Key, tool: str({ min: 1, max: 256 }), arguments: dictionary });
export type CallExtra = Static<typeof CallExtra>;
export const ExtraResult = obj({ provider: Key, tool: str(), isError: bool(), result: dictionary });
export type ExtraResult = Static<typeof ExtraResult>;
export const ops = {
  listExtras: method(ListExtras, Catalog),
  callExtra: method(
    obj({ provider: Key, tool: str({ min: 1, max: 256 }), argumentsJson: str({ min: 2, max: 100000 }) }),
    ExtraResult,
  ),
  save: method(obj({ config: Config, revision: int() })),
  inspect: method(obj({ service: Service }), arr(str())),
  key: method(obj({ service: Service, credential: str({ max: 2048 }), revision: int() })),
  request: method(Request, Answer),
};
export const Web = compass.thing("tools", {
  version: 1,
  implements: AgentTools,
  input: obj({}),
  override: true,
  make: { for: "people", atLeast: admin },
  seed: { name: "Web Compass", input: {} },
  state: { info: WorkspaceInfo },
  methods: ops,
  ticks: {
    read: { atLeast: viewer, label: words.message("read"), gives: ["info"] },
    use: {
      atLeast: viewer,
      for: "agents",
      label: words.message("use"),
      gives: ["read", "request", "listExtras", "callExtra"],
    },
    edit: {
      atLeast: admin,
      for: "people",
      label: words.message("edit"),
      gives: ["read", "save", "key", "inspect"],
    },
  },
});
