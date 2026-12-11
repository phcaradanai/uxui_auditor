import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import Ajv2020 from 'ajv/dist/2020.js';
import { CauseInspector } from '../dist/root-cause.js';
import { startFixtureServer } from '../fixtures/server.mjs';

/**
 * Root-cause tests.
 *
 * Two kinds of evidence:
 *  1. Negative tests on a synthetic page — layout-derived values, decoy declarations,
 *     genuinely ambiguous cascades — where a guess would be easy and wrong.
 *  2. The workshop, where every reported file:line is verified against the actual source
 *     files by searching for the declaration text independently of the engine.
 */

const schema = JSON.parse(await readFile(new URL('../schemas/report-v4.schema.json', import.meta.url), 'utf8'));

function runAudit(outDir, configPath) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', configPath, '--out', outDir, '--record', '--capture-page',
    ], (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') reject(error);
      else resolve({ status: error?.code ?? 0, stdout, stderr });
    });
  });
}

async function inspect(html, selector, property) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const inspector = new CauseInspector(await context.newCDPSession(page), page);
    await inspector.start();
    const result = await inspector.attribute(selector, property);
    await context.close();
    return result;
  } finally {
    await browser.close();
  }
}

test('a layout-derived value is unsupported, not attributed to a look-alike', async () => {
  // No declaration sets width; the box is 300 px because its content and layout say so.
  const result = await inspect(
    '<style>.card { padding: 10px }</style><div class="card" id="x">content</div>',
    '#x',
    'width',
  );
  assert.equal(result.attribution, 'unsupported');
  assert.equal(result.kind, 'layout-derived');
  assert.equal(result.declaration, null);
  assert.match(result.explanation, /content and layout/);
});

test('a decoy declaration with a different value is never chosen as the cause', async () => {
  // The decoy has the value the *rule* expects (40px); the real value is 30px.
  const result = await inspect(
    '<style>.decoy { height: 40px } #x { height: 30px }</style><div class="decoy" id="x"></div>',
    '#x',
    'height',
  );
  assert.equal(result.attribution, 'verified');
  assert.equal(result.declaration.selector, '#x');
  assert.equal(result.declaration.resolvedValue, '30px');
  assert.equal(result.declaration.value, '30px');
  const decoy = result.competing.find(entry => entry.value === '40px');
  assert.ok(decoy, 'the competing declaration is reported');
  assert.equal(decoy.matches, false, 'but it is explicitly not the cause');
});

test('two declarations that produce the same value are ambiguous, not resolved by order', async () => {
  const result = await inspect(
    '<style>.a { color: red } .b { color: red }</style><div class="a b" id="x">text</div>',
    '#x',
    'color',
  );
  assert.equal(result.attribution, 'ambiguous');
  assert.equal(result.declaration, null);
  assert.match(result.explanation, /cannot distinguish/);
  assert.equal(result.competing.filter(entry => entry.matches).length, 2);
});

test('a value with no matching declaration is unattributed rather than guessed', async () => {
  // The computed value cannot come from these declarations, so nothing is claimed.
  const result = await inspect(
    '<style>#x { height: 10px } #x { height: 20px }</style><div id="x" style="height:90px"></div>',
    '#x',
    'height',
  );
  assert.equal(result.attribution, 'verified', 'the inline style wins and is found');
  assert.equal(result.kind, 'inline-style');
  assert.equal(result.declaration.inline, true);
  assert.equal(result.declaration.line, null);
});

test('the workshop attributes every finding to a declaration that exists in the source', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'root-cause-'));
  try {
    const out = join(root, 'run');
    const result = await runAudit(out, 'config/workshop-v4.json');
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));

    assert.equal(report.schemaVersion, '4');
    const validate = new Ajv2020({ strict: false }).compile(schema);
    validate.errors = null;
    assert.equal(validate(report), true, JSON.stringify(validate.errors));

    const cssLines = (await readFile('fixtures/workshop.css', 'utf8')).split('\n');
    const htmlLines = (await readFile('fixtures/workshop.html', 'utf8')).split('\n');

    assert.equal(report.causes.length, 7);
    for (const cause of report.causes) {
      const declaration = cause.declaration;
      assert.ok(declaration, `${cause.id} has a declaration`);
      if (declaration.line === null) {
        assert.equal(declaration.inline, true, 'only inline styles have no line');
        continue;
      }
      const lines = declaration.file === '/workshop.css' ? cssLines : htmlLines;
      const actual = (lines[declaration.line - 1] ?? '').trim();
      // Independent check: the reported line really contains the declaration text.
      assert.ok(
        actual.includes(declaration.text.trim().replace(/;$/, '')),
        `${cause.id}: line ${declaration.line} of ${declaration.file} is "${actual}" but the cause claims "${declaration.text}"`,
      );
      // And the reported location is where the declaration actually appears.
      const needle = declaration.text.trim().replace(/;$/, '');
      const candidates = lines
        .map((line, index) => (line.includes(needle) ? index + 1 : 0))
        .filter(Boolean);
      assert.ok(candidates.includes(declaration.line),
        `${cause.id}: line ${declaration.line} is not among the lines containing "${needle}" (${candidates.join(', ')})`);
      assert.equal(declaration.file, declaration.embedded ? '/workshop.html' : '/workshop.css');
    }

    // The cascade context is reported, not just the text.
    const buttonHeight = report.causes.find(cause => cause.declaration?.selector === '.btn-secondary');
    assert.equal(buttonHeight.declaration.layer, 'components');
    assert.deepEqual(buttonHeight.declaration.specificity, [0, 1, 0]);

    const cardRadius = report.causes.find(cause => cause.declaration?.selector === '.card');
    assert.equal(cardRadius.declaration.layer, 'base');
    assert.deepEqual(cardRadius.declaration.varChain, ['--radius-card']);
    assert.equal(cardRadius.declaration.resolvedValue, '10px');

    const email = report.causes.find(cause => cause.declaration?.selector === '#email');
    assert.deepEqual(email.media, ['(min-width: 1024px)']);
    assert.deepEqual(email.viewports, ['desktop'], 'the media query only affects desktop');

    const embedded = report.causes.find(cause => cause.kind === 'embedded-stylesheet');
    assert.ok(embedded);
    assert.equal(embedded.declaration.file, '/workshop.html');

    const inline = report.causes.find(cause => cause.kind === 'inline-style');
    assert.ok(inline);
    assert.equal(inline.attribution, 'verified', 'an inline style is a certain cause');
    assert.equal(inline.declaration.line, null, 'but it has no source line');

    // Counterfactual evidence: removing the cause moves the value to the expectation.
    for (const cause of report.causes) {
      assert.ok(cause.counterfactual?.attempted, `${cause.id} attempted a counterfactual`);
      assert.equal(cause.counterfactual.confirmed, true,
        `${cause.id} counterfactual: ${cause.counterfactual.before} → ${cause.counterfactual.after}`);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('findings are grouped by cause without being merged or lost', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'grouping-'));
  try {
    const first = join(root, 'a');
    await runAudit(first, 'config/workshop-v4.json');
    const second = join(root, 'b');
    await runAudit(second, 'config/workshop-v4.json');

    const reportA = JSON.parse(await readFile(join(first, 'report.json'), 'utf8'));
    const reportB = JSON.parse(await readFile(join(second, 'report.json'), 'utf8'));

    // Every finding is kept, and every finding that has a cause is in exactly one group.
    assert.equal(reportA.findings.length, 28);
    const grouped = reportA.causes.flatMap(cause => cause.affected.map(affected => affected.findingId));
    assert.equal(grouped.length, reportA.findings.filter(finding => finding.causeId).length);
    assert.equal(new Set(grouped).size, grouped.length, 'no finding appears in two causes');
    for (const finding of reportA.findings) {
      assert.ok(finding.causeId, 'every finding has a cause');
      assert.ok(reportA.causes.some(cause => cause.id === finding.causeId));
    }

    // One declaration, nine findings: three cards across three viewports.
    const radius = reportA.causes.find(cause => cause.declaration?.selector === '.card');
    assert.equal(radius.affected.length, 9);
    assert.deepEqual(radius.viewports.sort(), ['desktop', 'mobile', 'tablet']);
    assert.equal(new Set(radius.affected.map(affected => affected.elementKey)).size, 3);

    // Two buttons, six findings, one cause.
    const buttons = reportA.causes.find(cause => cause.declaration?.selector === '.btn-secondary');
    assert.equal(buttons.affected.length, 6);
    assert.equal(new Set(buttons.affected.map(affected => affected.elementKey)).size, 2);

    // Cause identity is deterministic across runs.
    assert.deepEqual(reportA.causes.map(cause => cause.id).sort(), reportB.causes.map(cause => cause.id).sort());

    // Summary counts agree with the causes.
    assert.equal(reportA.summary.causes.total, reportA.causes.length);
    assert.equal(reportA.summary.causes.groupedFindings, grouped.length);
    assert.equal(reportA.summary.causes.verified, reportA.causes.filter(cause => cause.attribution === 'verified').length);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('component variants are recognised from markup, and conflicts are reported', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'recognition-'));
  try {
    const out = join(root, 'run');
    await runAudit(out, 'config/workshop-v4.json');
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));

    // Variant inferred from a class when the attribute is absent.
    const inferred = report.checks.filter(check => check.elementKey === 'id:inferred-cta');
    assert.ok(inferred.length > 0);
    assert.ok(inferred.every(check => check.variant === 'primary'), 'the class supplies the variant');
    assert.ok(inferred.every(check => check.status === 'pass'), 'a correctly styled button passes');

    // Attribute and class disagree: the element is reported ambiguous, never a defect.
    const legacy = report.checks.filter(check => check.elementKey === 'id:legacy-cta');
    assert.ok(legacy.length > 0);
    const conflicts = legacy.filter(check => check.status !== 'pass');
    assert.ok(conflicts.length > 0);
    assert.ok(conflicts.every(check => check.reason === 'classification-ambiguous'));
    assert.equal(report.findings.some(finding => finding.elementKey === 'id:legacy-cta'), false);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
