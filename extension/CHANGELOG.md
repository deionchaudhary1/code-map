# Changelog

## 0.3.0

- Exclude tracked bundles with .codemapignore and handle deep import graphs without recursive cycle detection.

## 0.2.0

- Inspect direct and transitive importers, trace a shortest path and jump to source.
- Honor nested ignore rules when building the graph.

## 0.1.0

- Open an interactive graph of JavaScript and TypeScript imports, cycles, and detectable HTTP connections in VS Code.
- Search the graph, inspect symbols, and open source locations in the editor.
- Refresh the graph on file changes and switch folders in multi-root workspaces.
