import { parentPort, workerData } from "node:worker_threads";
import { buildFileGraph, buildSymbolGraph, createFileGraphAnalyzer } from "../../src/analyzer/index.js";
import type { WorkerRequest, WorkerResponse } from "./protocol.js";

if (!parentPort) throw new Error("Code Map analysis must run in a worker.");
let workspace: { rootDir: string; analyzer: ReturnType<typeof createFileGraphAnalyzer> } | undefined;

parentPort.on("message", (request: WorkerRequest) => {
  let response: WorkerResponse;
  try {
    if (request.type === "analyze") {
      if (workspace?.rootDir !== request.rootDir) workspace = { rootDir: request.rootDir, analyzer: createFileGraphAnalyzer(request.rootDir) };
      if (request.resetCache) workspace.analyzer.reset();
    }
    const graph = request.type === "analyze"
      ? (workerData?.reuseAnalysis === false ? buildFileGraph(request.rootDir, { maxFiles: request.maxFiles, sourceTexts: request.sourceTexts })
        : workspace!.analyzer.analyze({ maxFiles: request.maxFiles, sourceTexts: request.sourceTexts }))
      : buildSymbolGraph(request.rootDir, request.fileId, { sourceTexts: request.sourceTexts });
    response = { id: request.id, type: "result", graph };
  } catch (error) {
    response = { id: request.id, type: "error", message: error instanceof Error ? error.message : String(error) };
  }
  parentPort!.postMessage(response);
});
