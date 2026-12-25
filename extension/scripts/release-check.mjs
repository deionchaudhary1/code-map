import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import AdmZip from 'adm-zip';

const root = path.resolve(import.meta.dirname, '../..');
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run this check with npm run check:extension from the repository root.');
const output = process.env.CODE_MAP_RELEASE_DIR
  ? path.resolve(process.env.CODE_MAP_RELEASE_DIR)
  : fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-release-'));
fs.mkdirSync(output, { recursive: true });
const report = { startedAt: new Date().toISOString(), node: process.version, platform: `${process.platform}-${process.arch}`, passed: false, steps: [], audits: {} };
const persist = () => fs.writeFileSync(path.join(output, 'release-results.json'), JSON.stringify(report, null, 2) + '\n');

function run(name, args, { cwd = root, allowFailure = false } = {}) {
  console.log(`Checking ${name}…`);
  const log = path.join(output, `${name}.log`);
  const descriptor = fs.openSync(log, 'w');
  const start = performance.now();
  let result;
  try { result = spawnSync(process.execPath, args, { cwd, env: process.env, stdio: ['ignore', descriptor, descriptor], timeout: 300000 }); }
  finally { fs.closeSync(descriptor); }
  const step = { name, gating: !allowFailure, passed: result.status === 0 && !result.error, exitCode: result.status, signal: result.signal, durationMs: performance.now() - start, log };
  report.steps.push(step);
  persist();
  if (!step.passed && !allowFailure) {
    process.stderr.write(fs.readFileSync(log, 'utf8').slice(-12000));
    throw new Error(`${name} failed (${result.error?.message ?? result.signal ?? result.status}); see ${log}`);
  }
  return log;
}

async function checkPackage() {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/package.json'), 'utf8'));
  const filename = path.join(root, 'extension', `${manifest.name}-${manifest.version}.vsix`);
  const zip = new AdmZip(filename);
  const entries = zip.getEntries().map((entry) => entry.entryName);
  for (const required of ['extension/package.json', 'extension/dist/extension.cjs', 'extension/dist/analysisWorker.cjs', 'extension/dist/webview/graph.js', 'extension/dist/webview/graph.css', 'extension/node_modules/ts-morph/package.json', 'extension/node_modules/ignore/package.json']) {
    assert.ok(entries.includes(required), `VSIX missing ${required}`);
  }
  assert.equal(manifest.publisher, 'deionchaudhary');
  assert.equal(manifest.name, 'code-map-live');
  assert.equal(manifest.license, 'MIT');
  for (const asset of ['readme.md', 'LICENSE.txt', 'THIRD-PARTY-NOTICES.txt', manifest.icon]) {
    assert.ok(entries.includes('extension/' + asset), `Missing Marketplace asset: ${asset}`);
  }
  const icon = zip.readFile('extension/' + manifest.icon);
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(icon.readUInt32BE(16) >= 128 && icon.readUInt32BE(16) === icon.readUInt32BE(20),
    'Expected a square PNG of at least 128 pixels');
  for (const entry of entries) {
    assert.ok(!entry.split('/').includes('..') && !path.isAbsolute(entry), `Unsafe package path: ${entry}`);
    assert.ok(!/^extension\/(src|tests|scripts|plans|changes|\.vscode|\.git)\//.test(entry), `Development files packaged: ${entry}`);
    assert.ok(!/^extension\/(?:\.env(?:\..*)?|.*\.vsix)$/.test(entry), `Local files packaged: ${entry}`);
  }
  const installed = path.join(output, 'package-workspace');
  fs.mkdirSync(installed, { recursive: true });
  let worker;
  try {
    zip.extractAllTo(installed, true);
    const packedManifest = JSON.parse(fs.readFileSync(path.join(installed, 'extension/package.json'), 'utf8'));
    for (const key of ['name', 'version', 'publisher', 'displayName', 'icon', 'license']) {
      assert.equal(packedManifest[key], manifest[key]);
    }
    worker = new Worker(path.join(installed, 'extension/dist/analysisWorker.cjs'));
    const graph = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Packaged worker timed out')), 30000);
      worker.once('error', (error) => { clearTimeout(timeout); reject(error); });
      worker.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Packaged worker exited ${code}`)); });
      worker.once('message', (message) => {
        clearTimeout(timeout);
        message.type === 'error' ? reject(new Error(message.message)) : resolve(message.graph);
      });
      worker.postMessage({ id: 1, type: 'analyze', rootDir: path.join(root, 'examples/demo'), maxFiles: 50, sourceTexts: { 'main.mjs': 'export function packagedUnsaved() {\n' } });
    });
    assert.equal(graph.stats.fileCount, 10);
    assert.ok(graph.nodes.find((node) => node.id === 'main.mjs').exports.includes('packagedUnsaved'));
    report.package = { filename, bytes: fs.statSync(filename).size, sha256: createHash('sha256').update(fs.readFileSync(filename)).digest('hex'), files: entries.length, isolatedPackagedWorkerPassed: true };
  } finally {
    if (worker) await worker.terminate();
    fs.rmSync(installed, { recursive: true, force: true });
  }
}

try {
  run('core-typecheck', [npmCli, 'run', 'typecheck']);
  run('extension-typecheck', [npmCli, '--prefix', 'extension', 'run', 'typecheck']);
  run('core-tests', [npmCli, 'test']);
  run('standalone-build', [npmCli, 'run', 'build']);
  run('extension-tests', [npmCli, 'run', 'test:extension']);
  run('webview-smoke', ['extension/scripts/smoke-webview.mjs']);
  run('native-integration', ['extension/scripts/test-integration.mjs']);
  for (const [name, directory] of [['root', '.'], ['web', 'web'], ['extension', 'extension']]) {
    const cwd = path.join(root, directory);
    const production = run(`audit-production-${name}`, [npmCli, 'audit', '--omit=dev', '--json'], { cwd, allowFailure: true });
    const data = JSON.parse(fs.readFileSync(production, 'utf8'));
    assert.ok(data.metadata?.vulnerabilities && !data.error, `Production audit unavailable: ${production}`);
    report.audits[name] = { production: data.metadata.vulnerabilities };
    assert.equal(data.metadata.vulnerabilities.total, 0, `${name} has production advisories; see ${production}`);
    const full = run(`audit-all-${name}`, [npmCli, 'audit', '--json'], { cwd, allowFailure: true });
    const all = JSON.parse(fs.readFileSync(full, 'utf8'));
    assert.ok(all.metadata?.vulnerabilities && !all.error, `Full audit unavailable: ${full}`);
    report.audits[name].allDependencies = all.metadata.vulnerabilities;
  }
  run('package', [npmCli, 'run', 'package:extension']);
  await checkPackage();
  report.passed = true;
  console.log(`Release checks passed. Evidence: ${path.join(output, 'release-results.json')}`);
  console.log('Production dependency audits gate release. All-dependency audits are recorded separately; review development-tool findings in the report.');
} catch (error) {
  report.error = error.message;
  console.error(error.message);
  process.exitCode = 1;
} finally { report.finishedAt = new Date().toISOString(); persist(); }
