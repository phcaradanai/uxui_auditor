import { spawn } from 'node:child_process';
import { startFixtureServer, fixtureOrigin } from '../fixtures/server.mjs';

const [script, ...args] = process.argv.slice(2);
if (!script) throw new Error('Usage: node scripts/with-fixture.mjs <script> [args]');

const server = await startFixtureServer();
try {
  console.log('Fixture listening at ' + fixtureOrigin);
  const child = spawn(process.execPath, [script, ...args], { stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', code => resolve(code ?? 2));
  });
  process.exitCode = code;
} finally {
  await new Promise(resolve => server.close(resolve));
}
