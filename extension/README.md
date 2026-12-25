# Code Map for VS Code

Explore imports, circular dependencies, and detectable HTTP routes and calls across a JavaScript or TypeScript project. Open the source for a file or connection directly from the interactive graph.

**Change impact** — Select a file and expand **Change impact** in the inspector. Search its direct and indirect importers, exclude type-only imports, or expand a hop count for a shortest import path. Select a result to jump to the import line in VS Code or inspect the file in the browser. Counts use visible static imports only. HTTP calls and runtime behavior are outside this analysis.

## Use Code Map

Open a trusted folder in VS Code Desktop 1.96 or later. Run **Open Code Map** from the Command Palette to analyze it. In a multi-root workspace, use **Code Map: Choose Workspace** to switch folders.

Search by file path, select a file to inspect its symbols, or select a connection to open its source location. Enable **Follow active editor** to select the current file whenever you switch editors. Use **Code Map: Refresh** to reread the selected workspace folder.

Code Map analyzes files and unsaved source edits on the workspace host. It runs without an external service or account.

Idle typing refreshes the map after a 250 ms pause; edits during analysis queue another pass. Unsaved text is overlaid in memory for existing, included source files; analysis never saves your files. Incomplete code is parsed on a best-effort basis. Reverting or closing a buffer restores disk content on refresh. Untitled files, ignored sources and unsaved project configuration are excluded; save new files and configuration to include them. Turning off `codeMap.autoRefresh` stops automatic typing and filesystem refreshes; **Refresh** still includes unsaved source text.

Analysis runs in a separate Node worker and graph layout runs in a webview worker. Refreshes retain the last successful graph, selection, and zoom; use **Fit** to reframe it. Typing reuses unchanged parsed source files while rebuilding imports, routes, API matches and cycles. File-set or dependency-declaration changes invalidate retained parser state. Manual **Refresh**, workspace switches and configuration events start fresh. Runtime coverage and AI explanations remain available through the standalone code-map app.

## Local release verification

From the repository root, run `npm run check:extension`. Install dependencies in the root, `web`, and `extension` first. The check runs typechecks, regression tests, both production builds, browser/CSP smoke tests, native VS Code integration, npm audits, VSIX packaging, archive checks and the extracted package's worker with its own dependencies. It writes logs and `release-results.json` to a temporary directory (override with `CODE_MAP_RELEASE_DIR`).

Set `CHROMIUM_PATH` if Chrome/Chromium is not in a standard location. `CODE_MAP_TEST_ROOT` selects the VS Code cache/evidence directory; `CODE_MAP_VSCODE_EXECUTABLE` can select an existing VS Code executable to avoid a runtime download. The check needs registry access for audits. Production dependency advisories fail release; full development dependency audit results are recorded for review. Missing runtimes or failed checks fail the command instead of being skipped. This command packages locally and does not publish to the Marketplace.

Run `npm run build:extension` followed by `npm run benchmark:extension -- /tmp/code-map-benchmark.json` for isolated worker latency and peak RSS measurements. Use `npm run benchmark:extension:cache -- /tmp/code-map-cache-benchmark.json` to compare fresh and retained-parser workers on identical source text, asserting identical graph snapshots. See the [original full-rebuild benchmark](../docs/benchmarks/2026-12-09.md) and [cache comparison](../docs/benchmarks/2026-12-19-cache.md) for methodology and limits.

![Code Map webview showing synthetic source locations](https://raw.githubusercontent.com/deionchaudhary1/code-map/main/docs/vscode-extension.png)

The screenshot shows the built webview with synthetic data. The native save/navigation flow is also tested in a VS Code Extension Development Host.

| Setting | Default | Effect |
| --- | --- | --- |
| `codeMap.autoRefresh` | `true` | Update the graph when supported sources or project configuration change. |
| `codeMap.maxFiles` | `5000` | Set the source-file limit for a workspace folder, from 1 to 20,000. |

## Build and install locally

Use Node.js 22 or later for the build tools. From the repository root, run the following commands.

```sh
npm ci
npm --prefix web ci
npm --prefix extension ci
npm --prefix extension run package
```

In the VS Code Extensions view, open **Views and More Actions** and choose **Install from VSIX…**. Select `extension/code-map-0.3.0.vsix`. If the `code` shell command is available, you can install from the repository root.

```sh
code --install-extension extension/code-map-0.3.0.vsix
```

`code-map-local` is the placeholder publisher ID for local builds. See the [Marketplace publishing guide](https://github.com/deionchaudhary1/code-map/blob/main/extension/PUBLISHING.md) to register your own publisher and prepare a public release.

## Develop and test

From the repository root, run `npm --prefix extension run build` after installing the dependencies above. Open the repository in VS Code and press **F5** using the **Run Code Map Extension** launch configuration. In the Extension Development Host, open a trusted folder such as `examples/demo` and run **Open Code Map**. Rebuild after source changes and restart the development host to pick them up.

```sh
npm --prefix extension run typecheck
npm --prefix extension test
npm --prefix extension run test:integration
```

The integration runner downloads VS Code 1.96.4 on first use and launches it with a temporary profile and a copy of the demo workspace. Set `CODE_MAP_VSCODE_EXECUTABLE` to use an existing VS Code executable, or `CODE_MAP_VSCODE_VERSION` to test a different version.

For the optional browser checks, set `CHROMIUM_PATH` to a Chrome/Chromium executable and run `npm --prefix extension run test:webview` from the repository root. The checks use synthetic graph data, a temporary browser profile, and the webview content security policy. They exercise the actual bundled layout worker and canvas interactions without a local HTTP server. No browser download is performed by that command.


### Exclude bundled files

Place a `.codemapignore` at the selected workspace root. Use one Git-style pattern per line, for example `*.min.mjs` or `public/vendor/`. These exclusions apply to the CLI, CI architecture check and VS Code map. The extension refreshes on saved changes. Negations only override earlier rules in the same file. Exclusions cannot re-include Git-ignored files. Keep source files you want checked inside the map.
