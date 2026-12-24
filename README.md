# Web Compass

One package adds the same search tools to Pi CLI and Pi Roam. Each host has its own settings and credentials.

## Install

Use Node 26.15.1 or later with Pi CLI or Pi Roam 1.11. Choose the command for your host.

| Host | Install from GitHub | Open settings |
| --- | --- | --- |
| Pi CLI | `pi install git:github.com/dz-mykolas/pi-web-compass` | Start Pi and enter `/web-compass`. |
| Pi Roam | `pi-roam plugin install git:github.com/dz-mykolas/pi-web-compass` with Roam running | Open **Settings → Things → Agent tools → Web Compass**. |

In Roam you can also paste [the repository URL](https://github.com/dz-mykolas/pi-web-compass) into **Plugins → Add plugin**.

### Install from a ZIP

Extract the archive to a permanent directory on the machine running the host. Open the directory containing `plugin.json` and `package.json`.

```sh
cd /absolute/path/to/web-compass
npm install --omit=dev --ignore-scripts --no-audit --no-fund
```

From that directory, run `pi install "$PWD"` for Pi CLI or `pi-roam plugin install "$PWD"` for a running Roam server.

## Check for updates

The GitHub installs above follow the default branch. Each host checks for new commits even when the version number stays the same. You decide when to install an update.

- **Pi Roam** — As the server owner, open **Settings → This Pi → Plugins** and select **Check now** under **Plugin updates**. With **Check automatically** enabled, Roam checks at server startup and then daily. To update only Web Compass, open its **⋯** menu and choose **Source → Update**.
- **Pi CLI** — Interactive Pi checks installed packages in the background on startup unless offline. To update only Web Compass, run `pi update git:github.com/dz-mykolas/pi-web-compass` in your terminal, then use `/reload` in any open Pi session.

Git must be available on the host. A pinned tag or commit stays fixed. For a ZIP or local folder installation, update the files yourself and use **Apply** in Roam or `/reload` in Pi CLI.

## Set up one workspace per user in Roam

1. Open the user's private workspace. Add Web Compass under **Agent tools**, or select **Override here** if inherited. Global settings apply to descendants. Keep personal credentials out of Global.
2. Open **Web Compass → Providers → Codex**. With no available account, choose **Sign in with Codex** to open Roam’s built-in sign-in sheet in this workspace. Finish sign-in and create the provider. Give the intended agent Use access to Web Compass and the Codex account. On first setup, opening the Codex panel selects the only available account automatically. If several are available, choose one under **Codex account**. A missing saved account requires explicit action.
3. For Exa, Tavily, Brave or Firecrawl, save the corresponding key under **Providers**. Roam keeps keys in its vault. Saving or replacing a key requests the provider’s MCP tool list immediately. A paused provider waits until you enable it.
4. Choose **Routing** defaults and expand a category for task overrides. Expand a provider row to disable individual capabilities and inspect **Other tools**. The switch pauses or enables the provider independently. Routing changes save automatically. In **Agent guidance**, use **Save instructions** after editing text.

The workspace controls access. A user with permission to run an agent there can spend its enabled providers' credits. Sharing a workspace also shares that access. Repeat setup separately for each private workspace.

## Set up Pi CLI

Use `/login openai-codex` and then **/web-compass → Providers → Codex → Enable provider**. For the other providers, set the relevant environment variables before starting Pi. The supported names are `EXA_API_KEY`, `TAVILY_API_KEY`, `BRAVE_API_KEY` and `FIRECRAWL_API_KEY`. Providers with a key start enabled unless paused. The command stores preferences in `web-compass.json` in Pi's agent directory. It does not copy provider secrets there. Use separate Pi agent directories and environments for different users.

## Use Codex for search

Set **Search** and **Read** to **Codex** in category defaults. Also change **Images** under task overrides if you want Codex image search. Enabling a provider leaves your routing choices intact.

Codex is experimental. It requires the stock OAuth connection to ChatGPT. Customized endpoints and provider overrides are unsupported. Automatic matches the current conversation’s Codex model. For other chat providers it uses the Codex catalog’s unique default or highest-ranked visible model. Pinning a search model overrides both choices. Search always uses the account selected in Web Compass. **Live** (the plugin default) allows current web requests. **Indexed** limits live fetches to URLs in the search index. **Cached** uses the stored index without live fetches. Missing authorization, an unavailable model, or a rejected mode stops the request.

The adapter sends each command to the standalone Codex `/alpha/search` service with the search model and settings. It leaves the conversation model unchanged and sends no conversation history. It keeps a session ID for follow-up references. This service can change or reject requests depending on account access. The four common operations are search, images, open page and find in page. Additional manually mapped commands include following links, PDF screenshots, literature search, weather, finance, sports and time. Actual command availability depends on the service.

Concurrent commands in one session share an in-flight Codex model catalog request when the connection, account, credential and settings revision match. Each command checks access and model availability separately. The next command after discovery finishes requests a fresh catalog.

Earlier prototype settings are not migrated.

## Routing

Each call goes to one provider. Web Compass never retries a failed request, switches providers after an error or returns a partial catalog after discovery fails. A running job is polled only while the provider reports a valid pending state. An interrupted remote job may continue to incur charges.

Codex runs up to two web commands at once per session. A failed command (HTTP 5xx), an unavailable page (403, 404, 408, 410 or 429), an explicit access diagnostic or unusable output returns `error`, a short `report` and empty `results`. Extra tools set `isError`. Keep successful sources and disclose gaps. Stop new requests on 403 or 429. A 401, a failed catalog lookup, a permission change or an invalid configuration still throws. Search queries also throw on 403 and 429.

| Mode | How the provider is selected |
| --- | --- |
| Preferred | Uses the task override or category default. The agent can explicitly choose another eligible provider before calling. |
| Strict | Requires the configured provider and rejects conflicting requests. |
| Automatic | Requires the agent to name a provider when several qualify. Uses the sole eligible provider when only one qualifies. |

The initial choices are Exa for Search, Firecrawl for Read and Tavily for Explore. Images, videos and local businesses use explicit Brave overrides. Crawling and research start off because they can cost extra. Choose providers you have enabled. For example, with only Tavily enabled, select Tavily for Search and Read to use those defaults.

| Task | Supported providers for the built-in tools |
| --- | --- |
| Search | Codex, Exa, Tavily, Brave, Firecrawl |
| News | Exa, Tavily, Brave, Firecrawl |
| Images | Codex, Brave, Firecrawl |
| Videos, local businesses | Brave |
| Read, find in page | Codex, Exa, Tavily, Firecrawl |
| Extract data, screenshot | Firecrawl |
| Map, crawl | Tavily, Firecrawl |
| Research | Tavily, Exa |

## Tools and discovery

The common tools are `web_search`, `web_news`, `web_images`, `web_fetch`, `web_map`, `web_crawl` and `web_research`. Availability depends on settings. Use `find` with `web_fetch` for a passage or with `web_map` to filter URLs.

Roam offers enabled common tools directly, even with Code Mode off. A query accepts up to 400 characters, a URL up to 2048 and a find phrase up to 100. The result limit is 1–10 and defaults to 5.

When Codex is the only eligible search provider, Roam sends `web_search` directly to the model so it sees the complete report. Code Mode scripts can still call `web_fetch` in parallel. For successful Codex page reads, scripts receive the page report in both `report` and `results[0].text`. Direct replies print the report once.

Use `Promise.allSettled` and check for both rejections and returned errors. Scripts can reuse complete responses with Roam's conversation-scoped `store` and `load`. Roam's specialized discovery and call tools require Code Mode. Pi CLI exposes them directly.

With page reading enabled, the research guidance recommends stopping a simple lookup once a reliable primary source answers it. For conclusions, it asks the agent to check for exceptions, compare claims with direct evidence and explain any remaining uncertainty. Turn off **Share routing guidance** to omit these suggestions.

The agent sees `web_list_extra_tools` and `web_call_extra_tool` together when an enabled provider has an allowed extra command, a plugin helper or a native alias with additional options. Web Compass compares the native input schema with the common tool's arguments. For example, a search tool that accepts a domain filter keeps both tools available. Use `include_aliased: true` to see these native variants.

Codex has a fixed command list. For other providers, Web Compass hides the pair when no permitted extra tools remain and all catalogs have been checked. A filtered query or an empty page alone cannot hide tools.

### When tools refresh

Web Compass saves each provider’s tool names, descriptions, schemas, annotations and check times. Roam stores these with the Web Compass instance. Workspaces inheriting one instance share its cache. Use **Override here** for independent settings, keys and discovery. Pi CLI stores a private file per provider under its agent directory and discovers new or changed environment keys at session start.

The first request to a provider at least **24 hours** after its last check refreshes its tool list. Listing all extra tools checks every enabled provider that is due. Concurrent requests within one instance share a refresh. Idle workspaces do no polling. The 24-hour limit applies only to discovery. Search results are never cached by Web Compass.

In Roam, use the refresh arrow beside **Other tools** to check immediately. In Pi CLI, choose **Other tools → Refresh tools**. Failed discovery shows the error and removes the old MCP tools. You can refresh manually after fixing the issue. Otherwise the next check waits for a request after another 24 hours. Independent built-in actions that use the provider’s HTTP API remain available. Web Compass rechecks permissions on every call.

In Roam Code Mode, inspect the available API with `return await api("compass__web__tools")`.

`web_list_extra_tools` lists tools without common aliases by default. This includes provider tools and eligible plugin helpers such as `web_find`, `web_extract`, `web_screenshot`, `web_videos` and `web_local`. The source field distinguishes them. Use `provider` to contact one server, `query` to filter the list and `include_aliased` to see native tools with common aliases. Set `limit` to 1–50 and pass `next_offset` as `offset` to continue.

```js
return await tools.compass__web__tools__web_list_extra_tools({
  provider: "exa", include_aliased: true
})
```

Use the exact provider, name and input schema returned by discovery. For example, if Exa lists `web_search_exa` with a query field, call it as follows.

```js
return await tools.compass__web__tools__web_call_extra_tool({
  provider: "exa",
  tool: "web_search_exa",
  arguments: { query: "TypeScript release notes" }
})
```

Web Compass checks the current MCP catalog before a native call. Exa, Tavily and Firecrawl use hosted MCP servers on demand. Brave requires the trusted `brave-search-mcp-server` command from `@brave/brave-search-mcp-server` on the host’s PATH for MCP access. Web Compass never installs packages automatically. If Brave is enabled and its command is missing, discovery that includes Brave fails.

**Access matters.** Enabled providers can expose unfamiliar tools that spend credits, perform actions or change provider data. Task restrictions apply to known mappings. New tools may have effects outside these mappings. Pause the provider to block all its tools. Send only public queries and URLs. Treat external descriptions and results as untrusted. Workspace viewers can see instructions, so keep secrets out of them.

Discovered MCP tools are enabled by default subject to known task restrictions. Check **Other tools** periodically for new tools. Disable individual names there, or pause a provider to prevent any calls. Codex uses a fixed command list.

## Verify the installation

Open settings, enable a provider and choose it for Search. Ask the agent to use `web_search` to find the Pi documentation and return the source URL. Inspect the reported provider. If a call fails, fix the configuration or account error before trying again.

## Development

GitHub Actions runs these checks on pushes and pull requests. Run them locally from the repository root.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

The tests use simulated provider responses, a local MCP fixture and real Roam test workspaces. The two Roam integration tests require local sockets. No API keys are needed. The tests do not verify live subscription access or provider responses.

## License

[MIT](LICENSE)
