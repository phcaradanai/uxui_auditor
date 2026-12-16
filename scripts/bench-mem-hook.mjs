/**
 * Preload hook for benchmark children: prints the process's peak resident set size at exit.
 *
 * Used by scripts/benchmark-phase415.mjs via `node --import` so the audit's own memory cost is
 * measured without changing the CLI.
 */
process.on('exit', () => {
  const usage = typeof process.resourceUsage === 'function' ? process.resourceUsage() : null;
  const memory = process.memoryUsage();
  console.error(`__BENCH_MEM__ ${JSON.stringify({
    maxRssKb: usage?.maxRSS ?? null,
    rssBytes: memory.rss,
    heapUsedBytes: memory.heapUsed,
    userCpuMs: usage ? Math.round((usage.userCPUTime ?? 0) / 1000) : null,
    systemCpuMs: usage ? Math.round((usage.systemCPUTime ?? 0) / 1000) : null,
  })}`);
});
