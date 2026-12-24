import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { tasks, extraCommands, type ApiKey } from "./shared.ts";
import {
  AddThing,
  useWorkspace,
  thingPage,
  type ThingSettingsProps,
  useAction,
  ErrorLine,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { initialAccount, selectAccount, searchModeHelp } from "./account.ts";
import { Web, keys, type Key, type Config } from "./contract.ts";
import { words } from "./messages.ts";
import {
  capability,
  flipped,
  extraEnabled,
  groups,
  sections,
  selected,
  groupChoices,
  type Group,
  choices,
  eligible,
  enabled,
  titles,
  labels,
  guidance,
} from "./routing.ts";
import s from "./panel.module.css";

const codexKind = builtInKindOf("openai-codex");
const watch = ["info"] as const;
const paths = {
  refresh: "M20 5v6h-6M4 19v-6h6M5 8a8 8 0 0 1 14.5 2M19 16a8 8 0 0 1-14.5-2",
  research: "M4 4h12v5M4 4v16h8M8 8h4m-4 4h2M20 15a4 4 0 1 1-8 0 4 4 0 0 1 8 0m-1 3 3 3",
  routing: "M4 5h4c6 0 3 14 9 14h4m-3-3 3 3-3 3M4 19h3c2 0 3-2 4-4M14 8c1-2 2-3 4-3h3m-3-3 3 3-3 3",
  providers: "M9 3H4a1 1 0 0 0-1 1v5h6ZM21 3h-6v6h6ZM9 15H3v6h6ZM21 15h-6v6h6Z",
  agent:
    "M8 5H5a2 2 0 0 0-2 2v13a1 1 0 0 0 1.6.8L9 18h9a2 2 0 0 0 2-2v-3M7 10h5m-5 4h8M18 1l1.5 4L23 6.5 19.5 8 18 12l-1.6-4L13 6.5 16.4 5Z",
  strict: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3",
  preferred: "m12 2 3 6.6 7 1-5.1 5 1.2 7-6.1-3.4-6.1 3.4 1.2-7-5.1-5 7-1Z",
  auto: "m10 4 2.4 6 5.6 2-5.6 2.2L10 21l-2.4-6.8L2 12l5.6-2ZM19 1v6m-3-3h6m-3 13v5m-2.5-2.5h5",
  search: "M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0",
  fetch: "M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h5",
  news: "M4 20a2 2 0 0 1-2-2V7h4M4 20h15a2 2 0 0 0 2-2V4H6v14a2 2 0 0 1-2 2M10 8h7m-7 4h7m-7 4h4",
  images: "M3 4h18v16H3zM3 17l5-5 4 4 3-3 6 6M16 8a1 1 0 1 0 0 2 1 1 0 1 0 0-2",
  map: "M9 2h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 7v5m-6 4v-4h12v4",
  down: "m6 9 6 6 6-6",
  up: "m6 15 6-6 6 6",
  next: "m9 6 6 6-6 6",
  back: "m15 6-6 6 6 6",
  check: "m5 12 4 4 10-10",
  shield: "m12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5zM9 11l2 2 4-4",
  info: "M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18M12 11v5m0-9v.3",
  code: "m7 6-6 6 6 6m10-12 6 6-6 6M14 3l-4 18",
};
function Icon({ id, size = 17 }: { id: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[id]} />
    </svg>
  );
}
function CompassIcon() {
  return (
    <svg width="1.2em" height="1.2em" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.8 18.2 9.6 9.6l4.8 4.8z" fill="#3092bd" />
      <path d="m18.2 5.8-3.8 8.6-4.8-4.8z" fill="#f57b54" />
    </svg>
  );
}
const marks = {
  exa: "M4 4h16L17 8H4zm0 6h12l-3 4H4zm0 6h16l-3 4H4z",
  tavily: "M2 5h20l-4 5h-5l-3 10H5l3-10H2z",
  firecrawl:
    "M13 1c2 7-4 6-3 12 2-1 4-3 5-6 6 6 6 14-2 15 3-4 0-5-1-8-1 3-4 4-2 8C1 20 3 12 7 8v3c2-2 5-5 6-10",
  brave: "M3 5l3 1 2-3h8l2 3 3-1-1 11-8 6-8-6zm4 4 4 6-1-5zm10 0-3 1-1 5z",
  codex: "m2 6 3-2 8 8-8 8-3-2 6-6zm10 11h10v3H12z",
};
function Mark({ id }: { id: Key | "codex" }) {
  return (
    <span className={s.mark} data-id={id}>
      <svg width="72%" height="72%" viewBox="0 0 24 24" aria-hidden="true">
        <path d={marks[id]} fillRule="evenodd" fill="currentColor" />
      </svg>
    </span>
  );
}
const modes = {
  strict: "Only the selected provider can run each task.",
  preferred: "The agent follows your picks unless another provider fits the task better.",
  auto: "The agent selects one compatible provider before each request.",
};
const names = { strict: "Strict", preferred: "Preferred", auto: "Automatic" };
const menu = { routing: "Routing", providers: "Providers", agent: "Agent guidance" };
type Tab = keyof typeof menu;
const detail = {
  codex: "Search the web, find images and read pages with your Codex account",
  exa: "Web, news, page reading and deep research",
  tavily: "Web, news, reading, site maps, crawling and research",
  brave: "Web, news, images, videos and local businesses",
  firecrawl: "Web, news, images, reading, extraction, screenshots, site maps and crawling",
};
type Props = ThingSettingsProps<typeof Web, typeof watch>;
function Settings({ workspace, held, readOnly }: Props) {
  const place = useWorkspace(workspace, watch);
  const models = useSessionModels(
    place.kind === "ready" ? workspace : undefined,
    place.kind === "ready" && place.held.data.info.kind === SessionWorkspace.name ? "own" : "new",
  );
  const accounts =
    models.kind === "ready" ? models.rows.filter((a) => a.providerName === "OpenAI Codex") : [];
  const [refreshing, setRefreshing] = useState<{ service: ApiKey; checkedAt: number }>();
  const discovery = useAction(held);
  const info = held.data.info,
    c = info.config;
  const edit = readOnly ? undefined : held.can.edit,
    action = useAction(held);
  const disabled = !edit || action.pending || discovery.pending;
  const account = accounts.find((a) => a.provider === c.codex.connection);
  const [tab, setTab] = useState<Tab>("routing");
  const [opened, open] = useState<Key>();
  const [addingIn, setAddingIn] = useState<typeof workspace>();
  const setup = useRef<typeof workspace | undefined>(undefined);
  const [draft, keyDraft] = useState("");
  const [confirm, ask] = useState(false);
  const [note, setNote] = useState<string>();
  const [saved, markSaved] = useState(false);
  const change = async (fields: Partial<Config>) => {
    if (!edit || disabled) return;
    const result = await action.run((ctx) =>
      edit.save({ config: { ...c, ...fields }, revision: info.revision }, ctx),
    );
    if (result.kind === "done") {
      markSaved(true);
      return true;
    }
  };
  const chooseAccount = (id: string) => void change({ codex: selectAccount(c.codex, id) });
  // Only bind on an explicit visit to this workspace's Codex panel. Consume
  // the visit before writing so a refused save does not trigger a retry.
  useEffect(() => {
    if (opened !== "codex" || setup.current !== workspace || models.kind === "loading" || disabled) return;
    setup.current = undefined;
    if (models.kind !== "ready") return;
    const id = initialAccount(c.codex.connection, accounts);
    if (id) chooseAccount(id);
  });
  const key = async (service: ApiKey, credential: string) => {
    if (!edit || disabled) return;
    const result = await action.run((ctx) => edit.key({ service, credential, revision: info.revision }, ctx));
    if (result.kind === "done") {
      keyDraft("");
      if (!credential) open(undefined);
      ask(false);
      markSaved(true);
    }
  };
  function toggleService(k: Key) {
    setRefreshing(undefined);
    setup.current = k === "codex" && opened !== k && edit ? workspace : undefined;
    open(k === opened ? undefined : k);
    keyDraft("");
    ask(false);
  }
  const toggle = (label: string, on: boolean, fn: () => void) => (
    <button
      type="button"
      className={s.toggle}
      role="switch"
      aria-label={label}
      aria-checked={on}
      disabled={disabled}
      onClick={fn}
    >
      <span />
    </button>
  );
  const has = (k: Key) => info.configured.includes(k);
  const active = keys.filter((k) => enabled(info, k));
  const [expandedGroup, setExpandedGroup] = useState<Group>();
  const prefs = c.settings;
  const options = (list: readonly Key[]) =>
    list.map((k) => (
      <option value={k} key={k}>
        {titles[k]}
        {active.includes(k) ? "" : " · inactive"}
      </option>
    ));
  const preview = guidance({ ...info, config: { ...c, note: note ?? c.note } });
  const accessPicker = (
    title: string,
    value: string,
    picks: [string, string][],
    set?: (v: string) => void,
  ) => (
    <label className={s.field}>
      <span>{title}</span>
      <span className={s.picker}>
        <select
          aria-label={title}
          value={value}
          disabled={disabled || !set}
          onChange={(e) => set?.(e.target.value)}
        >
          {picks.map(([id, text]) => (
            <option key={id} value={id}>
              {text}
            </option>
          ))}
        </select>
        <Icon id="down" size={14} />
      </span>
    </label>
  );
  const canAdd = place.kind === "ready" && !!place.held.can.make && !!codexKind;
  function modelPrompt() {
    if (models.kind === "loading") return "Loading accounts…";
    if (models.kind !== "ready") return "Accounts unavailable";
    if (account) return "No models available";
    if (accounts.length) return "Choose an account first";
    return canAdd && edit ? "Sign in to choose a model" : "Codex account required";
  }
  const codexSettings = (
    <div className={s.codexForm}>
      {models.kind === "failed" ? (
        <ErrorLine text={models.error} />
      ) : models.kind === "unavailable" ? (
        <ErrorLine text={models.why} />
      ) : models.kind === "loading" ? (
        <p className={s.note}>Loading Codex accounts…</p>
      ) : accounts.length === 0 ? (
        <>
          <div className={s.field}>
            <span>Codex account</span>
            {canAdd && edit ? (
              <button
                type="button"
                className={s.solid}
                disabled={disabled}
                onClick={() => setAddingIn(workspace)}
              >
                Sign in with Codex
              </button>
            ) : (
              <span className={s.note}>No available account</span>
            )}
          </div>
          {edit && !canAdd && <p className={s.note}>Ask a workspace admin to add an OpenAI Codex account.</p>}
        </>
      ) : account && accounts.length === 1 ? (
        <div className={s.field}>
          <span>Codex account</span>
          <strong className={s.accountName}>{account.name}</strong>
        </div>
      ) : (
        accessPicker(
          "Codex account",
          c.codex.connection,
          [
            ...(!account
              ? [
                  [c.codex.connection, c.codex.connection ? "Unavailable account" : "Choose an account"] as [
                    string,
                    string,
                  ],
                ]
              : []),
            ...accounts.map((a) => [a.provider, a.name] as [string, string]),
          ],
          chooseAccount,
        )
      )}
      {models.kind === "ready" && c.codex.connection && !account && (
        <p className={s.note}>
          The saved Codex account is unavailable here. Check workspace access or choose another account.
        </p>
      )}
      {addingIn === workspace && edit && codexKind && (
        <AddThing
          workspace={workspace}
          kind={codexKind}
          start={{ kind: codexKind.name }}
          onClose={() => setAddingIn(undefined)}
          onAdded={(added) => {
            setAddingIn(undefined);
            if (added.kind === "thing") chooseAccount(added.thing);
          }}
        />
      )}
      {account && account.models.length > 0
        ? accessPicker(
            "Search model",
            c.codex.model,
            [
              ["", "Automatic"],
              ...(c.codex.model && !account.models.some((m) => m.model === c.codex.model)
                ? [[c.codex.model, c.codex.model + " · unavailable"] as [string, string]]
                : []),
              ...account.models.map((m) => [m.model, m.name] as [string, string]),
            ],
            (model) => void change({ codex: { ...c.codex, model } }),
          )
        : accessPicker("Search model", "", [["", modelPrompt()]])}
      {account && !c.codex.model && (
        <p className={s.modeHelp}>Matches your Codex chat model. Other chats use the Codex default.</p>
      )}
      {accessPicker(
        "Search mode",
        c.codex.mode,
        [
          ["live", "Live"],
          ["indexed", "Indexed"],
          ["cached", "Cached"],
        ],
        (mode) => void change({ codex: { ...c.codex, mode: mode as Config["codex"]["mode"] } }),
      )}
      <p className={s.modeHelp} aria-live="polite">
        {searchModeHelp[c.codex.mode]}
      </p>
    </div>
  );
  const controls = (k: Key) => {
    const items = tasks.filter((t) => choices[t].includes(k));
    const catalog = info.catalogs.find((v) => v.service === k);
    const names =
      k === "codex" ? extraCommands : catalog?.checkedAt && !catalog.error ? catalog.names : undefined;
    const pending = refreshing?.service === k && discovery.pending;
    const updated = catalog?.lastDiscoveredAt ? new Date(catalog.lastDiscoveredAt) : undefined;
    const problem =
      catalog?.error ||
      (refreshing?.service === k && refreshing.checkedAt === catalog?.checkedAt
        ? discovery.error
        : undefined);
    const flip = (id: string) => void change({ disabled: flipped(c, id) });
    return (
      <>
        <div className={s.subhead}>
          <strong>Capabilities</strong>
          <small>
            {items.filter((t) => capability(c, k, t)).length} of {items.length} allowed
          </small>
        </div>
        <div className={s.grid}>
          {items.map((t) => (
            <div className={s.cell} key={t}>
              <span>{labels[t]}</span>
              {toggle(titles[k] + " · " + labels[t], capability(c, k, t), () => flip(k + ":task:" + t))}
            </div>
          ))}
        </div>
        <div className={s.catalogBox}>
          <details className={s.more}>
            <summary>
              <Icon id="next" size={15} />
              Other tools
              {k !== "codex" && catalog && (
                <small aria-live="polite">
                  {pending ? (
                    "Refreshing…"
                  ) : problem ? (
                    "Unavailable"
                  ) : !enabled(info, k) ? (
                    "Paused"
                  ) : updated ? (
                    <time dateTime={updated.toISOString()} title={updated.toLocaleString()}>
                      Updated{" "}
                      {updated.toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </time>
                  ) : (
                    "Not checked"
                  )}
                </small>
              )}
            </summary>
            {k !== "codex" && !catalog && <p className={s.note}>Save a key to discover tools.</p>}
            {k !== "codex" && catalog && !enabled(info, k) && (
              <p className={s.note}>Enable the provider to refresh tools.</p>
            )}
            {names?.length === 0 && <p className={s.note}>No additional tools reported.</p>}
            {names?.map((name) => (
              <div className={s.cell} key={name}>
                <span>
                  {k === "codex"
                    ? ((
                        {
                          screenshot: "PDF screenshot",
                          literature_search_query: "Literature search",
                          click: "Follow link",
                        } as Record<string, string>
                      )[name] ?? name[0].toUpperCase() + name.slice(1))
                    : name}
                </span>
                {toggle(titles[k] + " · " + name, extraEnabled(c, k, name), () => flip(k + ":tool:" + name))}
              </div>
            ))}
          </details>
          {k !== "codex" && catalog && (
            <button
              type="button"
              className={s.refresh}
              title="Refresh tools"
              aria-label={"Refresh " + titles[k] + " tools"}
              disabled={disabled || !enabled(info, k)}
              onClick={async () => {
                if (!edit) return;
                setRefreshing({ service: k, checkedAt: catalog.checkedAt });
                await discovery.run((ctx) => edit.inspect({ service: k }, ctx));
              }}
            >
              <Icon id="refresh" size={17} />
            </button>
          )}
          {problem && (
            <div role="alert" className={s.catalogError}>
              {problem}
            </div>
          )}
        </div>
      </>
    );
  };
  return (
    <div className={s.root} data-compass="">
      <div className={s.tabs}>
        {(Object.keys(menu) as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => {
              if (t === tab) return;
              setTab(t);
              open(undefined);
              keyDraft("");
              ask(false);
            }}
          >
            <Icon id={t} />
            {menu[t]}
          </button>
        ))}
        <span className={s.saved} role="status">
          {!edit ? (
            "Read only"
          ) : action.pending ? (
            "Saving…"
          ) : action.error ? (
            "Save failed"
          ) : note !== undefined && note !== c.note ? (
            "Draft"
          ) : saved ? (
            <>
              <Icon id="check" size={14} /> Saved
            </>
          ) : null}
        </span>
      </div>
      <ErrorLine text={action.error} />
      {tab === "routing" && (
        <>
          <div className={s.heading}>Provider selection</div>
          <div className={s.modes}>
            {(["strict", "preferred", "auto"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={c.mode === m}
                disabled={disabled}
                onClick={() => {
                  if (m !== c.mode) void change({ mode: m });
                }}
              >
                <Icon id={m} />
                {names[m]}
                <i />
              </button>
            ))}
          </div>
          <p className={s.note}>{modes[c.mode]}</p>
          {!active.length && (
            <div className={s.hint}>
              <Icon id="info" />
              <span>
                Enable a provider to use task preferences.{" "}
                <button className={s.link} onClick={() => setTab("providers")}>
                  Set up providers <Icon id="next" size={13} />
                </button>
              </span>
            </div>
          )}
          <div className={s.heading}>
            {c.mode === "auto" ? "Eligible providers" : "Category defaults"}
            <button className={s.link} onClick={() => setTab("providers")}>
              {active.length} of {keys.length} enabled <Icon id="next" size={13} />
            </button>
          </div>
          <div className={s.box}>
            {groups.map((g) => {
              const { title, items, summary, icon } = sections[g];
              const expanded = expandedGroup === g;
              const isAuto = c.mode === "auto";
              const primary = prefs.defaults[g];
              const count = items.filter((t) => prefs.overrides[t] && prefs.overrides[t] !== "off").length;
              const off = items.filter((t) => prefs.overrides[t] === "off").length;
              const available = items.filter((t) => {
                const target = selected(info, t);
                return isAuto
                  ? eligible(info, t).length > 0
                  : target !== "off" && eligible(info, t).includes(target);
              }).length;
              const problems = items.length - off - available;
              const single = g === "research";
              const groupOff = single && off === 1;
              return (
                <div key={g} className={s.group}>
                  <div className={s.top}>
                    <button
                      type="button"
                      className={s.expand}
                      aria-expanded={expanded}
                      aria-label={title + " capabilities"}
                      onClick={() => setExpandedGroup(expanded ? undefined : g)}
                    >
                      <Icon id={expanded ? "down" : "next"} size={15} />
                      <span className={s.glyph}>
                        <Icon id={icon} size={19} />
                      </span>
                      <span className={s.caption}>
                        <strong>{title}</strong>
                        {!isAuto && !!count && (
                          <span className={s.count}>
                            {count} {count === 1 ? "override" : "overrides"}
                          </span>
                        )}
                        {!!off && !single && <small>{off} off</small>}
                        <span>
                          {!isAuto && problems > 0 && active.length > 0
                            ? problems + " " + (problems === 1 ? "task needs" : "tasks need") + " a provider"
                            : summary}
                        </span>
                      </span>
                      {isAuto && (
                        <span className={s.ready}>
                          {groupOff ? "Off" : available + " of " + items.length + " ready"}
                        </span>
                      )}
                    </button>
                    {!isAuto && (
                      <label className={s.select}>
                        {groupOff ? (
                          <span>Off</span>
                        ) : (
                          <>
                            <Mark id={primary} />
                            <span>{titles[primary]}</span>
                          </>
                        )}
                        <Icon id="down" size={14} />
                        <select
                          aria-label={title + " default"}
                          disabled={disabled}
                          value={groupOff ? "off" : primary}
                          onChange={(e) => {
                            const v = e.target.value;
                            const overrides = { ...prefs.overrides };
                            if (single) {
                              if (v === "off") overrides.research = "off";
                              else delete overrides.research;
                            }
                            void change({
                              settings: {
                                defaults: { ...prefs.defaults, [g]: v === "off" ? primary : (v as Key) },
                                overrides,
                              },
                            });
                          }}
                        >
                          {single && <option value="off">Off</option>}
                          {options(groupChoices(g))}
                        </select>
                      </label>
                    )}
                  </div>
                  {expanded && (
                    <div className={s.details}>
                      <div className={s.detailHead} data-binary={isAuto || single}>
                        <span>Capability</span>
                        {isAuto && <span>Eligible providers</span>}
                        <span>{isAuto || single ? "Enabled" : "Provider"}</span>
                      </div>
                      {items.map((t) => {
                        const list = eligible(info, t);
                        const pick = prefs.overrides[t];
                        const setTask = (value: string) => {
                          const overrides = { ...prefs.overrides };
                          if (!value) delete overrides[t];
                          else overrides[t] = value as Key | "off";
                          void change({ settings: { ...prefs, overrides } });
                        };
                        const custom = !!pick && pick !== "off" && !isAuto;
                        const chosen = selected(info, t);
                        const shown = chosen === "off" ? undefined : chosen;
                        const reason = !shown
                          ? "Disabled"
                          : isAuto
                            ? list.length
                              ? null
                              : "No provider"
                            : !choices[t].includes(shown)
                              ? "Unsupported"
                              : !active.includes(shown)
                                ? "Inactive"
                                : !capability(c, shown, t)
                                  ? "Blocked"
                                  : custom
                                    ? "Override"
                                    : "Default";
                        return (
                          <div key={t} className={s.task}>
                            <span>
                              {labels[t]}
                              {reason &&
                                !((isAuto || single) && (reason === "Disabled" || reason === "Default")) && (
                                  <small data-custom={custom || false}>{reason}</small>
                                )}
                            </span>
                            {isAuto && (
                              <div className={s.chain}>
                                {list.map((k) => (
                                  <span aria-label={titles[k]} role="img" title={titles[k]} key={k}>
                                    <Mark id={k} />
                                  </span>
                                ))}
                              </div>
                            )}
                            {isAuto || single ? (
                              toggle("Enable " + labels[t], pick !== "off", () =>
                                setTask(pick === "off" ? "" : "off"),
                              )
                            ) : (
                              <label className={s.select} data-custom={custom || false}>
                                {shown ? (
                                  <>
                                    <Mark id={shown} />
                                    <span>{titles[shown]}</span>
                                  </>
                                ) : (
                                  <span>{pick === "off" ? "Off" : "Default"}</span>
                                )}
                                <Icon id="down" size={14} />
                                <select
                                  aria-label={labels[t] + " override"}
                                  disabled={disabled}
                                  value={pick ?? ""}
                                  onChange={(e) => setTask(e.target.value)}
                                >
                                  <option value="">Use {title} default</option>
                                  {options(choices[t])}
                                  <option value="off">Off</option>
                                </select>
                              </label>
                            )}
                          </div>
                        );
                      })}
                      <div className={s.foot}>
                        <span>
                          {g === "research"
                            ? "Research may take minutes and use extra credits."
                            : g === "explore"
                              ? "Crawling can use multiple credits."
                              : isAuto
                                ? "Only enabled, compatible providers are listed."
                                : "Choose an override if the default provider cannot run a task."}
                        </span>
                        {!isAuto && !!count && (
                          <button
                            type="button"
                            className={s.link}
                            disabled={disabled}
                            onClick={() => {
                              const overrides = { ...prefs.overrides };
                              for (const t of items) if (overrides[t] !== "off") delete overrides[t];
                              void change({ settings: { ...prefs, overrides } });
                            }}
                          >
                            Reset overrides
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      {tab === "providers" && (
        <>
          <div className={s.heading}>
            Search providers{" "}
            <small>
              {active.length} of {keys.length} enabled
            </small>
          </div>
          <div className={s.box}>
            {keys.map((k) => (
              <div key={k} className={s.group}>
                <div className={s.top}>
                  <button
                    type="button"
                    className={s.expand}
                    aria-expanded={opened === k}
                    aria-label={"Configure " + titles[k]}
                    onClick={() => toggleService(k)}
                  >
                    <Icon id={opened === k ? "down" : "next"} size={15} />
                    <Mark id={k} />
                    <span className={s.caption}>
                      <strong>{titles[k]}</strong>
                      {k === "codex" ? (
                        <small>Experimental</small>
                      ) : !has(k) ? (
                        <small>API key required</small>
                      ) : (
                        info.catalogs.some((v) => v.service === k && v.error) && (
                          <small className={s.catalogError}>Tools unavailable</small>
                        )
                      )}
                      <span>
                        {k === "codex" && has(k)
                          ? account
                            ? account.name + " · " + (c.codex.model || "Automatic") + " · " + c.codex.mode
                            : "Saved account unavailable"
                          : k === "codex" && models.kind === "ready" && accounts.length > 0
                            ? accounts.length === 1
                              ? accounts[0].name
                              : accounts.length + " accounts available"
                            : detail[k]}
                      </span>
                    </span>
                  </button>
                  {has(k) &&
                    toggle(
                      "Use " + titles[k],
                      enabled(info, k),
                      () =>
                        void change({
                          paused: c.paused.includes(k) ? c.paused.filter((x) => x !== k) : [...c.paused, k],
                        }),
                    )}
                </div>
                {opened === k && (
                  <div className={s.keybox}>
                    {k === "codex" ? (
                      codexSettings
                    ) : (
                      <>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (draft.trim()) void key(k, draft);
                          }}
                        >
                          <input
                            type="password"
                            autoComplete="new-password"
                            spellCheck={false}
                            aria-label={titles[k] + " API key"}
                            placeholder={has(k) ? "Replace saved key" : "Paste API key"}
                            maxLength={2048}
                            disabled={disabled}
                            value={draft}
                            onChange={(e) => {
                              ask(false);
                              keyDraft(e.target.value);
                            }}
                          />
                          <button type="submit" className={s.solid} disabled={disabled || !draft.trim()}>
                            Save key
                          </button>
                        </form>
                        {has(k) && (
                          <div className={s.remove}>
                            <button
                              type="button"
                              disabled={disabled}
                              className={s.danger}
                              onClick={() => (confirm ? void key(k, "") : ask(true))}
                            >
                              {confirm ? "Confirm removal" : "Remove key"}
                            </button>
                            {confirm && (
                              <button
                                type="button"
                                disabled={disabled}
                                className={s.link}
                                onClick={() => ask(false)}
                              >
                                Cancel
                              </button>
                            )}
                          </div>
                        )}
                      </>
                    )}
                    {controls(k)}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className={s.hint}>
            <Icon id="shield" />
            <span>
              Agents with access here can use enabled providers and spend credits. Roam keeps credentials in
              its vault.
            </span>
          </div>
        </>
      )}
      {tab === "agent" && (
        <>
          <div className={s.line}>
            <div>
              <strong>Share routing guidance</strong>
              <p className={s.note}>Include these preferences in the agent’s context.</p>
            </div>
            {toggle("Share routing guidance", c.hints, () => void change({ hints: !c.hints }))}
          </div>
          <div className={s.heading}>
            Custom instructions<small>{(note ?? c.note).length} / 500</small>
          </div>
          <textarea
            rows={3}
            disabled={disabled}
            aria-label="Custom instructions"
            maxLength={500}
            placeholder="Prefer primary sources and include the publication date."
            value={note ?? c.note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className={s.actions}>
            <span>Visible to agents and workspace viewers.</span>
            <button
              type="button"
              className={s.solid}
              disabled={disabled || note === undefined || note === c.note}
              onClick={async () => {
                if (note !== undefined && (await change({ note }))) setNote(undefined);
              }}
            >
              Save instructions
            </button>
          </div>
          <div className={s.heading}>
            Agent preview
            <small>
              {!c.hints
                ? "Sharing off"
                : note !== undefined && note !== c.note
                  ? "Unsaved preview"
                  : "Current settings"}
            </small>
          </div>
          <div className={s.preview}>
            <div>
              <Icon id="code" /> Web Compass preferences
            </div>
            <pre>{preview || "Enable a provider to generate task guidance."}</pre>
          </div>
          <div className={s.hint}>
            <Icon id="info" />
            The router checks provider availability and enforces strict mode even when guidance is off.
          </div>
        </>
      )}
    </div>
  );
}
export default defineFacet((_host, self) => {
  thingPage(self, Web, {
    title: words.message("title"),
    icon: CompassIcon,
    views: [],
    configuration: true,
    settings: { component: Settings, read: watch },
  });
  self.contribute(Translations, words.translations);
});
