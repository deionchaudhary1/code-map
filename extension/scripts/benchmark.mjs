import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';

const repo = path.resolve(import.meta.dirname, '../..');
const workerPath = path.join(repo, 'extension/dist/analysisWorker.cjs');
const repeats = 7;
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];

async function measure(root, expectedCount) {
  let id = 0;
  const start = performance.now();
  const worker = new Worker(workerPath);
  async function analyze(sourceTexts = {}) {
    const requestId = ++id;
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { cleanup(); reject(new Error('Analysis exceeded 120 seconds')); }, 120000);
      function cleanup() { clearTimeout(timeout); worker.off('message', message); worker.off('error', error); worker.off('exit', exit); }
      function message(reply) {
        if (reply.id !== requestId) return;
        cleanup();
        if (reply.type === 'error') reject(new Error(reply.message)); else resolve(reply.graph);
      }
      function error(err) { cleanup(); reject(err); }
      function exit(code) { cleanup(); reject(new Error(`Worker exited ${code}`)); }
      worker.on('message', message); worker.once('error', error); worker.once('exit', exit);
      worker.postMessage({ id: requestId, type: 'analyze', rootDir: root, maxFiles: 20000, sourceTexts });
    });
  }
  try {
    const graph = await analyze();
    const firstRequestMs = performance.now() - start;
    if (expectedCount) {
      assert.equal(graph.stats.fileCount, expectedCount);
      assert.equal(graph.stats.edgeCount, expectedCount);
      assert.equal(graph.stats.cycleCount, expectedCount / 10);
    }
    const fileId = graph.nodes[0]?.id;
    assert.ok(fileId, 'benchmark must analyze source files');
    const original = fs.readFileSync(path.join(root, fileId), 'utf8');
    const refreshMs = [];
    for (let i = 0; i < repeats; i++) {
      const text = `// unsaved benchmark edit ${i}\n${original}`;
      const before = performance.now();
      const refreshed = await analyze({ [fileId]: text });
      refreshMs.push(performance.now() - before);
      assert.equal(refreshed.stats.fileCount, graph.stats.fileCount);
      assert.equal(refreshed.stats.edgeCount, graph.stats.edgeCount);
      assert.equal(refreshed.nodes.find((node) => node.id === fileId).sizeBytes, Buffer.byteLength(text));
    }
    assert.equal(fs.readFileSync(path.join(root, fileId), 'utf8'), original);
    return {
      stats: graph.stats, sourceBytes: graph.nodes.reduce((total, node) => total + node.sizeBytes, 0),
      firstRequestMs, refreshMs, medianRefreshMs: percentile(refreshMs, 0.5),
      maxRefreshMs: Math.max(...refreshMs),
      // On Node, maxRSS is KiB on every supported platform, including macOS.
      peakProcessRssMiB: process.resourceUsage().maxRSS / 1024,
    };
  } finally { await worker.terminate(); }
}

if (process.argv[2] === '--child') {
  try { process.send(await measure(process.argv[3], Number(process.argv[4]) || undefined)); }
  catch (error) { process.send({ error: error.stack }); process.exitCode = 1; }
} else {
  const output = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'code-map-benchmark.json'));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-benchmark-'));
  try {
    const cases = [];
    for (const size of [20, 200, 1000]) {
      const root = path.join(temporary, String(size));
      fs.mkdirSync(path.join(root, 'src'), { recursive: true });
      fs.writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }));
      for (let n = 0; n < size; n++) {
        const target = Math.floor(n / 10) * 10 + ((n + 1) % 10);
        fs.writeFileSync(path.join(root, 'src', `module-${n}.ts`), `import { value as next } from '@/module-${target}';\nexport const value = ${n};\nexport function compute(input: number) { return input + value + next; }\n`);
      }
      cases.push({ name: `synthetic-${size}`, root, expectedCount: size });
    }
    cases.push({ name: 'code-map', root: repo });
    const results = [];
    for (const item of cases) {
      const value = await new Promise((resolve, reject) => {
        const child = fork(import.meta.filename, ['--child', item.root, String(item.expectedCount ?? '')], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
        let message;
        child.on('message', (data) => { message = data; });
        child.on('error', reject);
        child.on('exit', (code) => code === 0 && message && !message.error ? resolve(message) : reject(new Error(message?.error ?? `Benchmark child exited ${code}`)));
      });
      results.push({ name: item.name, ...value });
      console.log(`${item.name}: ${value.stats.fileCount} files, first ${value.firstRequestMs.toFixed(1)}ms, refresh median ${value.medianRefreshMs.toFixed(1)}ms, peak RSS ${value.peakProcessRssMiB.toFixed(1)}MiB`);
    }
    const report = {
      schemaVersion: 1, measuredAt: new Date().toISOString(),
      environment: { platform: os.platform(), release: os.release(), arch: os.arch(), cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, ramGiB: os.totalmem() / 1024 ** 3, node: process.version },
      revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
      workerSha256: createHash('sha256').update(fs.readFileSync(workerPath)).digest('hex'),
      extensionLockSha256: createHash('sha256').update(fs.readFileSync(path.join(repo, 'extension/package-lock.json'))).digest('hex'),
      analyzerVersion: JSON.parse(fs.readFileSync(path.join(repo, 'extension/node_modules/ts-morph/package.json'), 'utf8')).version,
      methodology: 'Each case uses a fresh child process and production worker. First request includes worker/compiler startup; OS file cache is uncontrolled (not a cold-disk measurement). Seven subsequent requests each rebuild the entire graph with one unsaved comment overlay. Timings include worker messages/graph transfer, exclude the 250ms editor debounce, graph rendering and layout. Memory is process-lifetime peak RSS including worker and benchmark driver; it is not incremental analysis memory. Cases run sequentially. Synthetic fixtures form groups of 10 cyclic modules, each with one configured alias import and one function. Real-repository size depends on checkout. No speedup or incremental-cache claim.',
      results,
    };
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    console.log(`Report: ${output}`);
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}
