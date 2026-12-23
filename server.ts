import {
  BACKGROUND_CONTEXT,
  defineFacet,
  int,
  obj,
  opt,
  str,
  type IdOf,
  type Context,
} from "@earendil-works/pi-roam/v1";
import { thingServer, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { compass } from "./plugin.ts";
import { Web, ops, Config, WorkspaceInfo, keys } from "./contract.ts";
import { apiKeys, type ApiKey } from "./shared.ts";
import type { SavedCatalog } from "./cache.ts";
import { defaults, validate, route, enabled } from "./routing.ts";
import { createExtras, type Credentials } from "./extras.ts";
import { dispatch } from "./services.ts";

const unpack = (raw?: string): Partial<Record<ApiKey, SavedCatalog>> =>
  raw === undefined ? {} : JSON.parse(raw);
const keyRefs = obj({ exa: str(), brave: str(), firecrawl: str(), tavily: str() });
const store = compass.thingValue(Web, "preferences", {
  version: 1,
  schema: obj({ config: Config, refs: keyRefs, revision: int(), catalogs: opt(str()) }),
  empty: { config: defaults, refs: { exa: "", brave: "", firecrawl: "", tavily: "" }, revision: 0 },
});
const Manager = compass.local("manager", {
  version: 1,
  params: { thing: str<IdOf<typeof Web>>() },
  members: { info: WorkspaceInfo, ...ops },
});
function expectRevision(old: number, requested: number) {
  if (old !== requested) throw Error("Settings changed in another window. Reopen Web Compass and retry.");
}
export default defineFacet((host) => {
  host.serve(Manager, ({ thing }, self) => {
    const db = store.at(self, thing);
    const vault = self.get(Secrets, {});
    const runtime = self.registry(ServerRuntime);
    let parsed: ReturnType<typeof unpack> = {};
    let last: string | undefined;
    function read(k: ApiKey) {
      const raw = db.value.value.catalogs;
      if (raw !== last) {
        parsed = unpack(raw);
        last = raw;
      }
      return parsed[k];
    }
    const { inspectTools, listExtras, callExtra, availability, status, ensure } = createExtras({
      binding: (k) => db.value.value.refs[k],
      read,
      write: async (k, binding, row) => {
        await runtime.value.host.root(
          async (ctx) =>
            db.update((v) => {
              if (!binding || v.refs[k] !== binding) throw Error("Provider changed during discovery.");
              return { ...v, catalogs: JSON.stringify({ ...unpack(v.catalogs), [k]: row }) };
            }, ctx),
          BACKGROUND_CONTEXT,
        );
      },
    });
    const info = self.derive([db.value], ([v]) => {
      const snapshot = {
        revision: v.revision,
        config: v.config,
        configured: keys.filter((k) => (k === "codex" ? !!v.config.codex.connection : !!v.refs[k])),
      };
      return {
        ...snapshot,
        extras: availability(snapshot),
        catalogs: apiKeys.filter((k) => !!v.refs[k]).map(status),
      };
    });
    function access(ctx: Context, timeout: number) {
      const snapshot = info.value;
      const checkRevision = () => expectRevision(db.value.value.revision, snapshot.revision);
      const deadline = AbortSignal.timeout(timeout);
      const signal = ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, deadline]) : deadline;
      const auth: Credentials = async (service, call) => {
        checkRevision();
        if (service === "codex") throw Error("Use the session Codex connection.");
        return withSecret(
          vault,
          { thing, token: db.value.value.refs[service] },
          (bytes) => {
            checkRevision();
            return call(new TextDecoder().decode(bytes));
          },
          ctx,
        );
      };
      return { snapshot, auth, signal, checkRevision };
    }
    self.open(
      async (ctx) =>
        vault.keepOnly({ thing, tokens: Object.values(db.value.value.refs).filter(Boolean) }, ctx),
      () => {},
    );
    return {
      info,
      save: async ({ config, revision }, ctx) => {
        validate(config);
        const was = info.value;
        await db.update((v) => {
          expectRevision(v.revision, revision);
          return { ...v, config, revision: revision + 1 };
        }, ctx);
        const { snapshot, auth, signal } = access(ctx, 40000);
        await Promise.all(
          apiKeys
            .filter((k) => enabled(snapshot, k) && !enabled(was, k))
            .map((k) => ensure(snapshot, k, auth, signal)),
        );
        return null;
      },
      key: async ({ service, credential, revision }, ctx) => {
        const key = credential.trim();
        if (key && !/^[!-~]+$/.test(key)) throw Error("The key contains spaces or invalid characters.");
        expectRevision(db.value.value.revision, revision);
        const previous = db.value.value.refs[service];
        let ref = "";
        if (key) {
          const data = new TextEncoder().encode(key);
          try {
            ref = await vault.put({ thing, value: data }, ctx);
          } finally {
            data.fill(0);
          }
        }
        await db.update((v) => {
          expectRevision(v.revision, revision);
          const catalogs = unpack(v.catalogs);
          delete catalogs[service];
          return {
            ...v,
            catalogs: JSON.stringify(catalogs),
            refs: { ...v.refs, [service]: ref },
            revision: revision + 1,
          };
        }, ctx);
        if (previous) await vault.remove({ thing, token: previous }, ctx);
        if (ref) {
          const { snapshot, auth, signal } = access(ctx, 40000);
          if (enabled(snapshot, service)) await ensure(snapshot, service, auth, signal);
        }
        return null;
      },
      request: async (args, ctx) => {
        const { snapshot, auth, signal } = access(
          ctx,
          args.task === "research" ? 240000 : args.task === "crawl" ? 105000 : 45000,
        );
        const service = route(snapshot, args.task, args.provider);
        if (service !== "codex") await ensure(snapshot, service, auth, signal);
        return dispatch(snapshot, args, auth, signal);
      },
      inspect: async ({ service }, ctx) => {
        const { snapshot, auth, signal, checkRevision } = access(ctx, 40000);
        const tools = await inspectTools(snapshot, service, auth, signal);
        checkRevision();
        return tools;
      },
      listExtras: async (args, ctx) => {
        const { snapshot, auth, signal, checkRevision } = access(ctx, 40000);
        const result = await listExtras(snapshot, args, auth, signal);
        checkRevision();
        return result;
      },
      callExtra: async (args, ctx) => {
        const { snapshot, auth, signal, checkRevision } = access(ctx, 140000);
        const values: unknown = JSON.parse(args.argumentsJson);
        if (!values || Array.isArray(values) || typeof values !== "object")
          throw Error("Expected an arguments object.");
        return callExtra(
          snapshot,
          { provider: args.provider, tool: args.tool, arguments: values },
          auth,
          signal,
          undefined,
          checkRevision,
        );
      },
    };
  });
  thingServer(host, Web, {
    values: [store],
    implement: ({ self, thing }) => {
      const manager = self.get(Manager, { thing });
      return {
        info: () => manager.info,
        save: (a, c) => manager.save(a, c),
        key: (a, c) => manager.key(a, c),
        request: (a, c) => manager.request(a, c),
        inspect: (a, c) => manager.inspect(a, c),
        listExtras: (a, c) => manager.listExtras(a, c),
        callExtra: (a, c) => manager.callExtra(a, c),
      };
    },
  });
});
