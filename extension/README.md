# Code Map — Live Dependency Graph

Before you change a shared file, find out what imports it. Code Map draws your JavaScript or TypeScript project inside VS Code and updates the graph as you edit. Select a file, follow a connection, and jump to the line that ties them together.

![A ten-file project with a circular import in red and two HTTP calls in orange](https://raw.githubusercontent.com/deionchaudhary1/code-map/main/docs/marketplace/overview.png)

## Open your first map

1. Open a trusted project folder in VS Code Desktop 1.96 or later.
2. Press **⌘⇧P** on macOS or **Ctrl+Shift+P** on Windows and Linux. Run **Open Code Map**.
3. Select a file on the graph or search by path. Choose a function, method, or class in the inspector to open its definition.

Turn on **Follow active editor** to keep the map focused on the file you're editing. Use **Fit** to bring the whole project back into view. In a multi-root workspace, run **Code Map: Choose Workspace** to switch folders.

## See what a change could affect

Expand **Change impact** to see direct and indirect importers. Filter by path, exclude type-only imports, or select a hop count to reveal a shortest import path. Choose an importer to jump to the relevant line.

In this example, only one service imports the storage module directly. The entry point and the route handler both depend on it through that service.

![Change impact for storage/projects.mjs with the two-hop path from main.mjs expanded](https://raw.githubusercontent.com/deionchaudhary1/code-map/main/docs/marketplace/impact.png)

## Follow a request from client to server

Select an orange HTTP connection to inspect the call site. When Code Map can match the method and path to a route in the workspace, you can open the route registration too. Red import connections mark circular dependencies.

![The API client with two GET calls linked to the server routes and their source lines](https://raw.githubusercontent.com/deionchaudhary1/code-map/main/docs/marketplace/api.png)

The screenshots show the extension panel with the [sample project](https://github.com/deionchaudhary1/code-map/tree/main/examples/demo). The graph uses static analysis. Dynamic paths can go unresolved, and change impact covers visible imports only.

## Control refresh and scope

Code Map analyzes source on your workspace host. It requires no account or external analysis service. After a 250 ms typing pause, the map includes unsaved changes to existing files without saving them. Save new files and configuration changes so Code Map can discover them.

| Setting | Default | What it controls |
| --- | --- | --- |
| `codeMap.autoRefresh` | `true` | Refresh on edits and filesystem changes. Run **Code Map: Refresh** for a manual update. |
| `codeMap.maxFiles` | `5000` | Maximum source files to analyze per folder, from 1 to 20,000. |

To leave generated bundles out of the graph, add a `.codemapignore` file at the workspace root with one Git-style pattern per line, such as `*.min.mjs` or `public/vendor/`. Git-ignored files stay excluded.

[Report an issue](https://github.com/deionchaudhary1/code-map/issues) · [Source and development](https://github.com/deionchaudhary1/code-map/tree/main/extension) · [MIT license](https://github.com/deionchaudhary1/code-map/blob/main/extension/LICENSE)
