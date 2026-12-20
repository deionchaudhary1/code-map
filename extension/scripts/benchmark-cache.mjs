import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

const root = path.resolve(import.meta.dirname, '../..');
const workerFile = path.join(root, 'extension/dist/analysisWorker.cjs');
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const iterations = 25;

async function measure(directory, mode) {
  let id = 0;
  const start = performance.now();
  const worker = new Worker(workerFile, { workerData: { reuseAnalysis: mode === 'cached' } });
  const pending = new Map();
  worker.on('message', (message) => {
    const job = pending.get(message.id);
    if (!job) return;
    pending.delete(message.id); clearTimeout(job.timeout);
    message.type === 'error' ? job.reject(new Error(message.message)) : job.resolve(message.graph);
  });
  const failed = (error) => { for (const job of pending.values()) { clearTimeout(job.timeout); job.reject(error); } pending.clear(); };
  worker.on('error', failed);
  worker.on('exit', (code) => failed(new Error(`Worker exited ${code}`)));
  function analyze(sourceTexts = {}) {
    return new Promise((resolve, reject) => {
      const requestId = ++id;
      const timeout = setTimeout(() => { pending.delete(requestId); reject(new Error('Analysis timed out')); }, 120000);
      pending.set(requestId, { resolve, reject, timeout });
      worker.postMessage({ id: requestId, type: 'analyze', rootDir: directory, maxFiles: 20000, sourceTexts });
    });
  }
  try {
    const initial = await analyze();
    const firstRequestMs = performance.now() - start;
    assert.ok(initial.nodes.length);
    const fileId = initial.nodes[0].id;
    const original = fs.readFileSync(path.join(directory, fileId), 'utf8');
    const sourceTreeSha256 = sha256(JSON.stringify(initial.nodes.map((node) => [node.id, sha256(fs.readFileSync(path.join(directory, node.id)))])));
    const graphHashes = [sha256(JSON.stringify(initial))];
    const samples = [];
    for (let index = 0; index < iterations; index++) {
      const before = performance.now();
      const graph = await analyze({ [fileId]: `// unsaved edit ${index}\n${original}` });
      const ms = performance.now() - before;
      samples.push({ ms, processRssMiB: process.memoryUsage().rss / 1024 ** 2 });
      assert.equal(graph.stats.fileCount, initial.stats.fileCount);
      graphHashes.push(sha256(JSON.stringify(graph)));
    }
    assert.equal(fs.readFileSync(path.join(directory, fileId), 'utf8'), original);
    return { mode, stats: initial.stats, sourceTreeSha256, firstRequestMs, samples,
      medianRefreshMs: median(samples.map((sample) => sample.ms)),
      medianFinalTenMs: median(samples.slice(-10).map((sample) => sample.ms)),
      peakProcessRssMiB: process.resourceUsage().maxRSS / 1024,
      graphHashes,
    };
  } finally { await worker.terminate(); }
}

if (process.argv[2] === '--child') {
  try { process.send(await measure(process.argv[3], process.argv[4])); }
  catch (error) { process.send({ error: error.stack }); process.exitCode = 1; }
} else {
  const output = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'code-map-cache-benchmark.json'));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cache-benchmark-'));
  try {
    const cases = [];
    for (const size of [20, 200, 1000]) {
      const directory = path.join(temporary, String(size)); fs.mkdirSync(directory);
      fs.writeFileSync(path.join(directory, 'tsconfig.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['./*'] } } }));
      for (let index = 0; index < size; index++) {
        const next = Math.floor(index / 10) * 10 + ((index + 1) % 10);
        fs.writeFileSync(path.join(directory, `module-${index}.ts`), `import { value as next } from '@/module-${next}';\nexport const value = ${index};\nexport function run(n: number) { return n + next + value; }\n`);
      }
      cases.push({ name: `synthetic-${size}`, directory, size });
    }
    cases.push({ name: 'code-map', directory: root });
    const results = [];
    for (const fixture of cases) {
      const modes = {};
      for (const mode of ['fresh', 'cached']) {
        modes[mode] = await new Promise((resolve, reject) => {
          const child = fork(import.meta.filename, ['--child', fixture.directory, mode], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
          let result;
          child.on('message', (value) => { result = value; });
          child.on('error', reject);
          child.on('exit', (code) => code === 0 && result && !result.error ? resolve(result) : reject(new Error(result?.error ?? `Child exited ${code}`)));
        });
        console.log(`${fixture.name} ${mode}: median ${modes[mode].medianRefreshMs.toFixed(1)}ms; peak RSS ${modes[mode].peakProcessRssMiB.toFixed(1)}MiB`);
      }
      assert.deepEqual(modes.fresh.graphHashes, modes.cached.graphHashes, `${fixture.name}: graph snapshots must be identical in both modes`);
      assert.equal(modes.fresh.sourceTreeSha256, modes.cached.sourceTreeSha256);
      if (fixture.size) {
        assert.equal(modes.fresh.stats.fileCount, fixture.size);
        assert.equal(modes.fresh.stats.edgeCount, fixture.size);
        assert.equal(modes.fresh.stats.cycleCount, fixture.size / 10);
      }
      results.push({ name: fixture.name, identicalSnapshots: modes.fresh.graphHashes.length, modes });
    }
    const report = {
      schemaVersion: 1, measuredAt: new Date().toISOString(), iterations,
      environment: { node: process.version, platform: process.platform, release: os.release(), arch: os.arch(), cpu: os.cpus()[0]?.model, ramGiB: os.totalmem() / 1024 ** 3 },
      sourceBaseCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
      workerSha256: sha256(fs.readFileSync(workerFile)),
      extensionLockSha256: sha256(fs.readFileSync(path.join(root, 'extension/package-lock.json'))),
      rootLockSha256: sha256(fs.readFileSync(path.join(root, 'package-lock.json'))),
      webLockSha256: sha256(fs.readFileSync(path.join(root, 'web/package-lock.json'))),
      analyzerVersion: JSON.parse(fs.readFileSync(path.join(root, 'extension/node_modules/ts-morph/package.json'))).version,
      methodology: 'Same built worker and fixtures; fresh mode creates a project per request, cached mode reuses parsed sources. Each fixture/mode runs in a fresh isolated child, sequentially, fresh then cached (order not counterbalanced). OS caches uncontrolled. First request includes startup. Twenty-five refreshes overlay the same single source with a changing comment; all 26 graph snapshots must match SHA-256 hashes across modes. Wall time includes message transfer; debounce/layout/rendering excluded. RSS includes the driver and worker; peak covers process lifetime and is not incremental allocation or a leak test. Final-ten median is secondary, to expose warm-up/GC effects. All raw samples are retained; no confidence intervals or causal claims from one local run.',
      results,
    };
    fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    console.log(`Report: ${output}`);
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}
