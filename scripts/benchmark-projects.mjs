// Run from the checkout after building. Only committed source and configuration
// are materialized. No package installs, servers or project commands are run.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { buildFileGraph, createFileGraphAnalyzer } from "../dist/analyzer/index.js";

const projects = process.argv.slice(2);
const omitBundles = projects[0] === "--omit-minified";
if (omitBundles) projects.shift();
if (!projects.length) throw Error("Pass one or more Git project directories");
const results = [];
for (const project of projects) {
  const git = (...args) => execFileSync("git", ["-C", project, ...args], {maxBuffer: 32000000});
  const commit = git("rev-parse", "HEAD").toString().trim();
  const root = mkdtempSync(path.join(tmpdir(), "code-map-source-"));
  try {
    for (const row of git("ls-tree", "-rz", commit).toString().split("\0")) {
      if (!/^100(644|755) blob /.test(row)) continue;
      const id = row.slice(row.indexOf("\t")+1);
      if (omitBundles && /\.min\.[mc]?js$/.test(id)) continue;
      if (!/\.(?:[jt]sx?|[mc]js|gitignore|codemapignore)$/.test(id) &&
          !/^(?:package|[jt]sconfig(?:\..+)?)\.json$/.test(path.basename(id))) continue;
      const file = path.resolve(root, id);
      assert.ok(file.startsWith(root + path.sep));
      mkdirSync(path.dirname(file), { recursive:true });
      writeFileSync(file, git("cat-file", "blob", row.split("\t")[0].split(" ")[2]));
    }
    const cached = createFileGraphAnalyzer(root);
    const graph = cached.analyze();
    const id = graph.nodes.map(n => n.id).sort()[0];
    const original = readFileSync(path.join(root,id), "utf8");
    const samples = {fresh:[], cached:[]};
    for (let i=0; i<7; i++) {
      const opts = {sourceTexts:{[id]:original + "\n// overlay " + i}};
      const answers = {};
      for (const mode of i%2 ? ["cached","fresh"] : ["fresh","cached"]) {
        const start = performance.now();
        answers[mode] = mode === "fresh" ? buildFileGraph(root,opts) : cached.analyze(opts);
        samples[mode].push(Number((performance.now()-start).toFixed(2)));
      }
      assert.deepEqual(answers.fresh, answers.cached);
    }
    const {fileCount,edgeCount,skippedFiles} = graph.stats;
    assert.equal(skippedFiles,0);
    results.push({project:path.basename(path.resolve(project)),commit,fileCount,edgeCount,samples});
  } finally { rmSync(root, {recursive:true, force:true}); }
}
console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,omitBundles,results},null,2));
