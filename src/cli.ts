import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { parseConfig } from './config.js';

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: 'config/m1.json' },
      out: { type: 'string', default: 'out' },
      'validate-config': { type: 'boolean' },
    },
  });
  const raw = await readFile(values.config!, 'utf8');
  const config = parseConfig(raw);
  if (values['validate-config']) {
    console.log('Valid config');
    return 0;
  }
  const [{ audit }, { writeReport }] = await Promise.all([
    import('./audit.js'), import('./report.js'),
  ]);
  const outDir = values.out!;
  const report = await audit(config, raw, outDir);
  await writeReport(outDir, report);
  console.log(JSON.stringify(report.summary));
  return report.findings.length ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
