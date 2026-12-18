#!/usr/bin/env node
// scripts/measure-build-memory.mjs — run a command and report the peak memory
// of its whole process tree.
//
//   node scripts/measure-build-memory.mjs [--label NAME] -- npm run build
//
// Vercel's standard build machine has 8 GB for EVERYTHING the build runs, and
// it SIGKILLs the build when the sum goes over. `next build --webpack` is a
// main process plus a webpack worker per compiler (server, edge, client) plus
// page-data workers, and most of a worker's memory is outside the V8 heap, so
// neither --max-old-space-size nor `/usr/bin/time` (largest single process)
// says how close a build is to that line. This samples every process under the
// command from /proc and sums their resident memory, which is what the
// container limit counts.
//
// Linux only (/proc). Prints one `build-memory:` JSON line at the end, and the
// same as a table in $GITHUB_STEP_SUMMARY when that is set. Exits with the
// command's own exit code.

import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, appendFileSync } from 'node:fs';

const argv = process.argv.slice(2);
let label = 'build';
const sep = argv.indexOf('--');
if (sep === -1 || sep === argv.length - 1) {
  console.error('usage: measure-build-memory.mjs [--label NAME] -- <command...>');
  process.exit(2);
}
const opts = argv.slice(0, sep);
const command = argv.slice(sep + 1);
const li = opts.indexOf('--label');
if (li !== -1 && opts[li + 1]) label = opts[li + 1];

const INTERVAL_MS = 200;

function readProcs() {
  const procs = new Map();
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8');
      // comm can contain spaces and parentheses; fields after the LAST ')' are fixed.
      const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      const ppid = Number(rest[1]);
      const status = readFileSync(`/proc/${name}/status`, 'utf8');
      const m = /VmRSS:\s+(\d+) kB/.exec(status);
      const rssKb = m ? Number(m[1]) : 0;
      procs.set(Number(name), { ppid, rssKb });
    } catch {
      // The process exited between readdir and read.
    }
  }
  return procs;
}

function describe(pid) {
  try {
    const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
    const s = cmd.join(' ');
    if (/webpack-build|build-worker|jest-worker|processChild|static-worker/i.test(s)) {
      return s.replace(/.*node_modules\/next\/dist\//, 'next/').slice(0, 120);
    }
    return s.slice(0, 120);
  } catch {
    return '?';
  }
}

const child = spawn(command[0], command.slice(1), { stdio: 'inherit' });
const startedAt = Date.now();
let peak = { totalKb: 0, atMs: 0, processes: [] };
let samples = 0;

const timer = setInterval(() => {
  const procs = readProcs();
  const children = new Map();
  for (const [pid, p] of procs) {
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(pid);
  }
  const tree = [];
  const stack = [child.pid];
  while (stack.length) {
    const pid = stack.pop();
    if (!procs.has(pid)) continue;
    tree.push(pid);
    for (const c of children.get(pid) ?? []) stack.push(c);
  }
  const totalKb = tree.reduce((sum, pid) => sum + procs.get(pid).rssKb, 0);
  samples += 1;
  if (totalKb > peak.totalKb) {
    peak = {
      totalKb,
      atMs: Date.now() - startedAt,
      processes: tree
        .map((pid) => ({ pid, rssMb: Math.round(procs.get(pid).rssKb / 1024) }))
        .filter((p) => p.rssMb >= 50)
        .sort((a, b) => b.rssMb - a.rssMb)
        .slice(0, 6)
        .map((p) => ({ ...p, cmd: describe(p.pid) })),
    };
  }
}, INTERVAL_MS);

child.on('exit', (code, signal) => {
  clearInterval(timer);
  const result = {
    label,
    exitCode: code,
    signal,
    seconds: Math.round((Date.now() - startedAt) / 1000),
    peakMb: Math.round(peak.totalKb / 1024),
    peakAtSeconds: Math.round(peak.atMs / 1000),
    samples,
    atPeak: peak.processes,
  };
  console.log(`build-memory: ${JSON.stringify(result)}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = peak.processes.map((p) => `| ${p.rssMb} MB | \`${p.cmd.replace(/\|/g, '/')}\` |`).join('\n');
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### ${label}: peak ${result.peakMb} MB at ${result.peakAtSeconds}s (exit ${code ?? signal}, ${result.seconds}s)\n\n| RSS | Process at the peak |\n|---|---|\n${rows}\n\n`,
    );
  }
  process.exit(code ?? 1);
});
