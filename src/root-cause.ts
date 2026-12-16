/**
 * CSS root-cause attribution.
 *
 * Uses the Chromium DevTools Protocol to find which declaration produced a measured
 * value, where that declaration lives, and whether removing it changes the value.
 *
 * The central rule: a declaration is only reported as the cause when evidence establishes
 * it. Cascade order comes from the browser, but the *claim* is verified by matching the
 * declaration's resolved value against the computed value. If nothing matches, the result
 * is `unattributed` — never a guess.
 */
import type { CDPSession, Page } from 'playwright';
import type { Rect } from './contracts.js';
import {
  captureClipArtifact, classifyCounterfactualOutcome, DEFAULT_DENSITY,
  type SupplementalCounterfactualEntry, type SupplementalImageArtifact,
} from './supplemental.js';

export type Attribution = 'verified' | 'partial' | 'ambiguous' | 'unsupported' | 'unattributed';
export type CauseKind =
  | 'declared' | 'inline-style' | 'embedded-stylesheet' | 'inherited'
  | 'user-agent' | 'layout-derived' | 'content-derived' | 'unattributed';

export interface DeclarationInfo {
  /** The declaration exactly as authored, e.g. `height: 36px`. */
  text: string;
  property: string;
  value: string;
  /** Value after resolving var() references. */
  resolvedValue: string;
  important: boolean;
  origin: 'author' | 'user-agent' | 'user';
  layer: string | null;
  media: string[];
  selector: string;
  specificity: [number, number, number];
  /** File path relative to the site root, or the page URL for inline blocks. */
  file: string;
  line: number | null;
  column: number | null;
  /** True when the browser gave an exact text range for this declaration. */
  rangeKnown: boolean;
  inline: boolean;
  embedded: boolean;
  varChain: string[];
}

export interface CompetingDeclaration extends DeclarationInfo {
  /** Whether this declaration's resolved value equals the computed value. */
  matches: boolean;
}

export interface CounterfactualEvidence {
  attempted: boolean;
  applied: boolean;
  /** The value the property had before the counterfactual. */
  before: string | null;
  /** The value after replacing the declaration with the confirmed expectation. */
  after: string | null;
  expected: string | null;
  /** True when removing the cause moved the value to the confirmed expectation. */
  confirmed: boolean;
  reason?: string;
}

export interface AttributionResult {
  kind: CauseKind;
  attribution: Attribution;
  property: string;
  computedValue: string;
  explanation: string;
  reason?: string;
  declaration: DeclarationInfo | null;
  competing: CompetingDeclaration[];
  inheritedFrom: { selector: string; depth: number } | null;
  counterfactual: CounterfactualEvidence | null;
}

/** Options for capturing the experimental before/after pair. */
export interface CounterfactualVisualOptions {
  /** Run directory: images are written under `supplemental/counterfactual/`. */
  outDir: string;
  causeId: string;
  findingId: string;
  viewportId: string;
  density?: number;
  /** CSS px of context kept around the element in both captures. */
  marginCss?: number;
  /** Extra settle time after applying the declaration, in ms. */
  settleMs?: number;
}

/** The sidecar record for one cause, without the group size the audit knows. */
export type CounterfactualVisualEntry = Omit<SupplementalCounterfactualEntry, 'affectedCount'>;

const SHORTHANDS: Record<string, string[]> = {
  padding: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  'border-width': ['border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width'],
  border: ['border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width'],
  'border-radius': ['border-top-left-radius', 'border-top-right-radius',
    'border-bottom-right-radius', 'border-bottom-left-radius'],
  'border-top': ['border-top-width'],
  'border-right': ['border-right-width'],
  'border-bottom': ['border-bottom-width'],
  'border-left': ['border-left-width'],
  font: ['font-size', 'line-height', 'font-weight', 'font-family'],
  background: ['background-color'],
};

const INHERITED = new Set(['color', 'font-size', 'line-height', 'font-weight']);
const LAYOUT_DERIVED = new Set(['width', 'height']);

interface SheetHeader {
  styleSheetId: string;
  sourceURL: string;
  isInline: boolean;
  startLine: number;
  startColumn: number;
}

/** Per-page CDP helper: enables the domains, records stylesheet headers, caches texts. */
export class CauseInspector {
  private readonly cdp: CDPSession;
  private readonly page: Page;
  private readonly sheets = new Map<string, SheetHeader>();
  private readonly texts = new Map<string, string>();
  private readonly computedByNode = new Map<number, Map<string, string>>();
  private rootNodeId: number | null = null;

  constructor(cdp: CDPSession, page: Page) {
    this.cdp = cdp;
    this.page = page;
  }

  async start(): Promise<void> {
    this.cdp.on('CSS.styleSheetAdded', (event: { header: SheetHeader }) => {
      this.sheets.set(event.header.styleSheetId, event.header);
    });
    await this.cdp.send('DOM.enable');
    await this.cdp.send('CSS.enable');
    const { root } = await this.cdp.send('DOM.getDocument', { depth: 0 }) as { root: { nodeId: number } };
    this.rootNodeId = root.nodeId;
  }

  async nodeFor(selector: string): Promise<number | null> {
    if (this.rootNodeId === null) return null;
    try {
      const { nodeId } = await this.cdp.send('DOM.querySelector', {
        nodeId: this.rootNodeId, selector,
      }) as { nodeId: number };
      return nodeId || null;
    } catch {
      return null;
    }
  }

  private async matchedStyles(nodeId: number): Promise<any> {
    return this.cdp.send('CSS.getMatchedStylesForNode', { nodeId });
  }

  private async computed(nodeId: number): Promise<Map<string, string>> {
    const cached = this.computedByNode.get(nodeId);
    if (cached) return cached;
    const { computedStyle } = await this.cdp.send('CSS.getComputedStyleForNode', { nodeId }) as {
      computedStyle: { name: string; value: string }[];
    };
    const map = new Map(computedStyle.map(entry => [entry.name, entry.value]));
    this.computedByNode.set(nodeId, map);
    return map;
  }

  private async sheetText(styleSheetId: string): Promise<string | null> {
    if (this.texts.has(styleSheetId)) return this.texts.get(styleSheetId)!;
    try {
      const { text } = await this.cdp.send('CSS.getStyleSheetText', { styleSheetId }) as { text: string };
      this.texts.set(styleSheetId, text);
      return text;
    } catch {
      return null;
    }
  }

  /** Resolve `var(--x)` chains against computed custom properties. */
  private resolveVars(value: string, computed: Map<string, string>): { value: string; chain: string[] } {
    const chain: string[] = [];
    let current = value;
    for (let depth = 0; depth < 6 && current.includes('var('); depth++) {
      const next = current.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (_m, name, fallback) => {
        const resolved = computed.get(name);
        if (resolved !== undefined && resolved !== '') {
          if (!chain.includes(name)) chain.push(name);
          return resolved;
        }
        return fallback ?? '';
      });
      if (next === current) break;
      current = next;
    }
    return { value: current.trim(), chain };
  }

  private fileFor(header: SheetHeader | undefined): { file: string; embedded: boolean } {
    if (!header) return { file: this.page.url(), embedded: true };
    if (header.isInline) {
      try {
        return { file: new URL(header.sourceURL || this.page.url()).pathname, embedded: true };
      } catch {
        return { file: this.page.url(), embedded: true };
      }
    }
    try {
      return { file: new URL(header.sourceURL).pathname, embedded: false };
    } catch {
      return { file: header.sourceURL, embedded: false };
    }
  }

  /** Resolve a declared value the way the browser would (handles named colours). */
  private async resolveDeclared(property: string, declared: string): Promise<string> {
    try {
      return await this.page.evaluate(({ prop, value }) => {
        const probe = document.createElement('div');
        probe.style.setProperty(prop, value);
        document.body.appendChild(probe);
        const resolved = getComputedStyle(probe).getPropertyValue(prop);
        probe.remove();
        return resolved;
      }, { prop: property, value: declared });
    } catch {
      return declared;
    }
  }

  /** Match a declared value, resolving keywords through the browser when needed. */
  private async matchValue(property: string, declared: string, computedValue: string): Promise<boolean> {
    if (this.valueMatches(property, declared, computedValue)) return true;
    const isColour = property === 'color' || property === 'background-color';
    if (isColour && !/^(#|rgb)/i.test(declared.trim())) {
      const resolved = await this.resolveDeclared(property, declared);
      return this.valueMatches(property, resolved, computedValue);
    }
    return false;
  }
  private valueMatches(property: string, declared: string, computedValue: string): boolean {
    const normaliseHex = (raw: string): string | null => {
      const match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/i.exec(raw.trim());
      if (match) {
        return `#${[match[1], match[2], match[3]]
          .map(channel => Number(channel).toString(16).padStart(2, '0')).join('')}`;
      }
      return /^#[0-9a-f]{6}$/i.test(raw.trim()) ? raw.trim().toLowerCase() : null;
    };
    if (property === 'color' || property === 'background-color') {
      const a = normaliseHex(declared);
      const b = normaliseHex(computedValue);
      return Boolean(a && b && a === b);
    }
    if (property === 'font-weight') {
      return Number.parseInt(declared, 10) === Number.parseInt(computedValue, 10);
    }
    const a = Number.parseFloat(declared);
    const b = Number.parseFloat(computedValue);
    if (Number.isFinite(a) && Number.isFinite(b)) return Math.abs(a - b) <= 0.01;
    return declared.trim() === computedValue.trim();
  }

  private async declarationFor(
    rule: any,
    property: string,
    computed: Map<string, string>,
    layerName: string | null,
  ): Promise<DeclarationInfo | null> {
    const properties: any[] = rule.style?.cssProperties ?? [];
    for (const entry of properties) {
      if (entry.implicit) continue;
      const covers = entry.name === property || (SHORTHANDS[entry.name] ?? []).includes(property);
      if (!covers) continue;
      const { value: resolvedValue, chain } = this.resolveVars(String(entry.value ?? ''), computed);
      const header = rule.style?.styleSheetId ? this.sheets.get(rule.style.styleSheetId) : undefined;
      const { file, embedded } = this.fileFor(header);
      let line: number | null = null;
      let column: number | null = null;
      let text = `${entry.name}: ${entry.value}`;
      const range = entry.range;
      if (range && header) {
        const base = header.isInline ? header.startLine : 0;
        line = base + range.startLine + 1;
        column = range.startColumn + 1;
        const sheetText = header.styleSheetId ? await this.sheetText(header.styleSheetId) : null;
        if (sheetText) {
          const lines = sheetText.split('\n');
          if (range.startLine === range.endLine) {
            text = lines[range.startLine]?.slice(range.startColumn, range.endColumn) ?? text;
          }
        }
      }
      const specificity = rule.selectorList?.selectors?.[0]?.specificity ?? { a: 0, b: 0, c: 0 };
      const layers: { text: string }[] = rule.layers ?? [];
      return {
        text,
        property: entry.name,
        value: String(entry.value ?? ''),
        resolvedValue,
        important: Boolean(entry.important),
        origin: rule.origin === 'user-agent' ? 'user-agent' : rule.origin === 'user' ? 'user' : 'author',
        layer: layers.length ? layers[layers.length - 1].text : layerName,
        media: (rule.media ?? []).map((media: { text: string }) => media.text).filter(Boolean),
        selector: rule.selectorList?.text ?? '',
        specificity: [specificity.a ?? 0, specificity.b ?? 0, specificity.c ?? 0],
        file,
        line,
        column,
        rangeKnown: Boolean(range),
        inline: false,
        embedded,
        varChain: chain,
      };
    }
    return null;
  }

  /** Attribute one property on one element. */
  async attribute(selector: string, property: string): Promise<AttributionResult> {
    const empty: AttributionResult = {
      kind: 'unattributed', attribution: 'unattributed', property, computedValue: '',
      explanation: '', declaration: null, competing: [], inheritedFrom: null, counterfactual: null,
    };

    const nodeId = await this.nodeFor(selector);
    if (!nodeId) {
      return { ...empty, reason: 'node-not-found', explanation: 'The element could not be located for inspection.' };
    }
    const computed = await this.computed(nodeId);
    const computedValue = computed.get(property) ?? '';
    if (!computedValue) {
      return { ...empty, reason: 'no-computed-value', explanation: `The browser reports no computed value for ${property}.` };
    }

    const candidates: DeclarationInfo[] = [];
    const matches: boolean[] = [];

    const collect = async (styles: any, depth: number, inheritedSelector: string | null) => {
      const inline: any[] = styles.inlineStyle?.cssProperties ?? [];
      for (const entry of inline) {
        if (entry.implicit) continue;
        const covers = entry.name === property || (SHORTHANDS[entry.name] ?? []).includes(property);
        if (!covers) continue;
        const { value: resolvedValue, chain } = this.resolveVars(String(entry.value ?? ''), computed);
        candidates.push({
          text: `${entry.name}: ${entry.value}`,
          property: entry.name,
          value: String(entry.value ?? ''),
          resolvedValue,
          important: Boolean(entry.important),
          origin: 'author',
          layer: null,
          media: [],
          selector: inheritedSelector ?? '(inline style)',
          specificity: [1, 0, 0],
          file: this.page.url(),
          line: null,
          column: null,
          rangeKnown: false,
          inline: true,
          embedded: true,
          varChain: chain,
        });
        matches.push(await this.matchValue(property, resolvedValue, computedValue));
      }
      for (const entry of styles.matchedCSSRules ?? []) {
        const declaration = await this.declarationFor(entry.rule, property, computed, null);
        if (!declaration) continue;
        candidates.push(declaration);
        matches.push(await this.matchValue(property, declaration.resolvedValue, computedValue));
      }
      void depth;
    };

    const styles = await this.matchedStyles(nodeId);
    await collect(styles, 0, null);

    // Inherited properties: walk up the parent chain when nothing is declared here.
    let inheritedFrom: { selector: string; depth: number } | null = null;
    if (!candidates.some((_candidate, index) => matches[index]) && INHERITED.has(property)) {
      let current = selector;
      for (let depth = 1; depth <= 5; depth++) {
        const parentSelector = await this.page.evaluate((sel) => {
          const element = document.querySelector(sel);
          const parent = element?.parentElement;
          if (!parent) return null;
          if (parent.id) return `#${CSS.escape(parent.id)}`;
          const tag = CSS.escape(parent.localName);
          let index = 1;
          for (let sibling = parent.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
            if (sibling.localName === parent.localName) index++;
          }
          return `${tag}:nth-of-type(${index})`;
        }, current).catch(() => null);
        if (!parentSelector) break;
        const parentNode = await this.nodeFor(parentSelector);
        if (!parentNode) break;
        const parentStyles = await this.matchedStyles(parentNode);
        const before = candidates.length;
        await collect(parentStyles, depth, parentSelector);
        if (candidates.length > before && candidates.slice(before).some((_c, i) => matches[before + i])) {
          inheritedFrom = { selector: parentSelector, depth };
          break;
        }
        current = parentSelector;
      }
    }

    const matchingIndices = matches.map((match, index) => (match ? index : -1)).filter(index => index >= 0);
    const competing: CompetingDeclaration[] = candidates.map((candidate, index) => ({
      ...candidate, matches: matches[index],
    }));

    if (matchingIndices.length === 0) {
      const layoutDerived = LAYOUT_DERIVED.has(property) && candidates.length === 0;
      if (layoutDerived) {
        return {
          ...empty,
          kind: 'layout-derived',
          attribution: 'unsupported',
          computedValue,
          competing,
          reason: 'layout-derived',
          explanation: `No declaration sets ${property}; the value comes from the element's content and layout, `
            + 'so there is no CSS declaration to point at.',
        };
      }
      return {
        ...empty,
        attribution: 'unattributed',
        computedValue,
        competing,
        reason: candidates.length ? 'cascade-mismatch' : 'no-declaration',
        explanation: candidates.length
          ? `Declarations exist for ${property} but none of their values match the computed value ${computedValue}. `
            + 'The value probably comes from a shorthand, an inherited value or layout, so no cause is claimed.'
          : `No declaration was found for ${property}; the value ${computedValue} is not attributable from CSS alone.`,
      };
    }

    const winnerIndex = matchingIndices[matchingIndices.length - 1];
    const winner = candidates[winnerIndex];
    const alsoMatching = matchingIndices.filter(index => index !== winnerIndex);
    const ambiguous = alsoMatching.length > 0 && alsoMatching.some(index =>
      candidates[index].selector !== winner.selector || candidates[index].file !== winner.file);

    const kind: CauseKind = winner.inline ? 'inline-style'
      : winner.origin === 'user-agent' ? 'user-agent'
        : inheritedFrom ? 'inherited'
          : winner.embedded ? 'embedded-stylesheet'
            : 'declared';

    const attribution: Attribution = ambiguous ? 'ambiguous'
      : winner.inline || winner.line !== null ? 'verified'
        : 'partial';

    const where = winner.line === null ? winner.file : `${winner.file}:${winner.line}:${winner.column}`;
    const layerText = winner.layer ? ` in layer “${winner.layer}”` : '';
    const mediaText = winner.media.length ? ` under ${winner.media.join(' and ')}` : '';
    const varText = winner.varChain.length ? ` through ${winner.varChain.join(' → ')}` : '';
    const inheritedText = inheritedFrom ? ` inherited from ${inheritedFrom.selector}` : '';
    const explanation = ambiguous
      ? `${property} is ${computedValue}, and ${alsoMatching.length + 1} declarations produce that value; `
        + 'the browser cannot distinguish between them from the result alone.'
      : `${property} is ${computedValue} because of “${winner.text}” at ${where}`
        + `${layerText}${mediaText}${varText}${inheritedText}.`;

    return {
      kind,
      attribution,
      property,
      computedValue,
      explanation,
      ...(attribution === 'partial' ? { reason: 'no-source-range' } : {}),
      declaration: ambiguous ? null : winner,
      competing,
      inheritedFrom,
      counterfactual: null,
    };
  }

  /**
   * Counterfactual: in an isolated page, replace the winning declaration with the confirmed
   * expectation and re-measure. This never touches the audited page or its evidence.
   */
  /** Compare a measured value with an expectation, tolerating colour notation. */
  private sameValue(property: string, actual: string, expected: string): boolean {
    const toHex = (raw: string): string | null => {
      const match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/i.exec(raw.trim());
      if (match) {
        return `#${[match[1], match[2], match[3]]
          .map(channel => Number(channel).toString(16).padStart(2, '0')).join('')}`;
      }
      return /^#[0-9a-f]{6}$/i.test(raw.trim()) ? raw.trim().toLowerCase() : null;
    };
    if (property === 'color' || property === 'background-color') {
      const a = toHex(actual);
      const b = toHex(expected);
      return Boolean(a && b && a === b);
    }
    const numeric = (raw: string) => Number.parseFloat(raw);
    const a = numeric(actual);
    const b = numeric(expected);
    if (Number.isFinite(a) && Number.isFinite(b)) return Math.abs(a - b) <= 0.01;
    return actual.trim() === expected.trim();
  }
  /** Replace one declaration inside a style block by rewriting the block's text. */
  private async replaceDeclarationText(
    cdp: CDPSession,
    styleSheetId: string,
    styleRange: { startLine: number; startColumn: number; endLine: number; endColumn: number },
    declarationRange: { startLine: number; startColumn: number; endLine: number; endColumn: number },
    property: string,
    expectedCssValue: string,
  ): Promise<{ applied: boolean; reason?: string }> {
    try {
      const { text } = await cdp.send('CSS.getStyleSheetText', { styleSheetId }) as { text: string };
      const offsetAt = (line: number, column: number): number => {
        let offset = 0;
        for (let current = 0; current < line; current++) {
          const next = text.indexOf('\n', offset);
          if (next === -1) return text.length;
          offset = next + 1;
        }
        return offset + column;
      };
      const styleStart = offsetAt(styleRange.startLine, styleRange.startColumn);
      const styleEnd = offsetAt(styleRange.endLine, styleRange.endColumn);
      const declStart = offsetAt(declarationRange.startLine, declarationRange.startColumn);
      const declEnd = offsetAt(declarationRange.endLine, declarationRange.endColumn);
      if (!(styleStart < declStart && declStart < declEnd && declEnd <= styleEnd)) {
        return { applied: false, reason: 'declaration-outside-style-range' };
      }
      const original = text.slice(declStart, declEnd);
      const terminator = original.trimEnd().endsWith(';') ? ';' : '';
      const rewritten = text.slice(styleStart, declStart)
        + `${property}: ${expectedCssValue}${terminator}`
        + text.slice(declEnd, styleEnd);
      await cdp.send('CSS.setStyleTexts', {
        edits: [{ styleSheetId, range: styleRange, text: rewritten }],
      });
      return { applied: true };
    } catch (error) {
      return { applied: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
  /** Read the computed value directly from the page (used for stability reads). */
  private async readComputed(page: Page, selector: string, property: string): Promise<string | null> {
    return page.evaluate(({ sel, prop }) => {
      const element = document.querySelector(sel);
      if (!element) return null;
      return getComputedStyle(element).getPropertyValue(prop) || null;
    }, { sel: selector, prop: property });
  }

  /** Element geometry in CSS document coordinates, plus document/viewport/scroll. */
  private async readGeometry(page: Page, selector: string): Promise<ElementGeometry | null> {
    return page.evaluate((sel) => {
      const element = document.querySelector(sel);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const root = document.documentElement;
      const body = document.body;
      return {
        rectCss: { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height },
        scroll: { x: scrollX, y: scrollY },
        document: {
          width: Math.max(root.scrollWidth, root.offsetWidth, root.clientWidth, body?.scrollWidth ?? 0, body?.offsetWidth ?? 0),
          height: Math.max(root.scrollHeight, root.offsetHeight, root.clientHeight, body?.scrollHeight ?? 0, body?.offsetHeight ?? 0),
        },
        viewport: { width: innerWidth, height: innerHeight },
      };
    }, selector);
  }

  /** Wait for layout and rendering to settle: two frames, fonts ready, then a short pause. */
  private async settle(page: Page, settleMs: number): Promise<void> {
    await page.evaluate(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const fonts = (document as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts;
      if (fonts?.ready) await fonts.ready;
    });
    await new Promise((resolve) => setTimeout(resolve, settleMs));
  }

  /**
   * The shared counterfactual experiment.
   *
   * With `visuals` it also captures the before image (before applying anything), then the after
   * image with the same clip, so the pair is aligned by construction. The numeric evidence keeps
   * the exact shape `counterfactual()` has always returned.
   */
  private async runCounterfactual(
    page: Page,
    selector: string,
    property: string,
    declaration: DeclarationInfo,
    expectedCssValue: string,
    visuals?: CounterfactualVisualOptions,
  ): Promise<{ evidence: CounterfactualEvidence; entry: CounterfactualVisualEntry | null }> {
    const evidence: CounterfactualEvidence = {
      attempted: true, applied: false, before: null, after: null,
      expected: expectedCssValue, confirmed: false,
    };
    const density = visuals?.density ?? DEFAULT_DENSITY;
    const margin = visuals?.marginCss ?? 24;
    const settleMs = visuals?.settleMs ?? 80;
    const started = Date.now();

    let beforeRect: Rect | null = null;
    let afterRect: Rect | null = null;
    let clip: Rect | null = null;
    let beforeStable = true;
    let afterStable = true;
    let beforeImage: SupplementalImageArtifact | null = null;
    let afterImage: SupplementalImageArtifact | null = null;
    let aligned = false;
    let alignment: CounterfactualVisualEntry['alignment'] = null;
    let geometryBefore: ElementGeometry | null = null;
    let geometryAfter: ElementGeometry | null = null;
    let dpr: number | null = null;
    let failure: string | null = null;

    const finalize = (): { evidence: CounterfactualEvidence; entry: CounterfactualVisualEntry | null } => {
      if (!visuals) return { evidence, entry: null };
      const hasImages = Boolean(beforeImage && afterImage);
      if (!beforeStable || !afterStable) {
        // Never claim a confirmed correction from unstable readings.
        evidence.confirmed = false;
        evidence.reason = evidence.reason ?? 'unstable-readings';
      }
      const classified = classifyCounterfactualOutcome({
        attempted: true,
        applied: evidence.applied,
        confirmed: evidence.confirmed,
        beforeStable,
        afterStable,
        hasImages,
        reason: failure ?? evidence.reason ?? null,
      });
      const entry: CounterfactualVisualEntry = {
        causeId: visuals.causeId,
        findingId: visuals.findingId,
        viewportId: visuals.viewportId,
        selector,
        property,
        representative: true,
        verificationScope: 'representative-element-only',
        declaration: {
          file: declaration.file, line: declaration.line, column: declaration.column,
          selector: declaration.selector, text: declaration.text, value: declaration.value,
          resolvedValue: declaration.resolvedValue, layer: declaration.layer, inline: declaration.inline,
        },
        experimental: { property, value: expectedCssValue, text: `${property}: ${expectedCssValue}` },
        before: { value: evidence.before, rectCss: beforeRect, stable: beforeStable },
        expected: { value: expectedCssValue, unit: expectedCssValue.endsWith('px') ? 'px' : '' },
        after: { value: evidence.after, rectCss: afterRect, stable: afterStable },
        confirmed: evidence.confirmed,
        outcome: classified.outcome,
        reason: classified.reason,
        aligned,
        alignment,
        images: { before: beforeImage, after: afterImage },
        environment: {
          method: 'cdp-page-capture-screenshot-clip',
          isolated: true,
          devicePixelRatio: dpr ?? 1,
          density,
          settleMs,
          waitedMs: Date.now() - started,
        },
        knownDifferences: [
          'captured in an isolated context; the audited page and its canonical evidence were not modified',
          'the experimental declaration was applied in memory and disposed with the context',
        ],
      };
      return { evidence, entry };
    };

    try {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('DOM.enable');
      await cdp.send('CSS.enable');
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 }) as { root: { nodeId: number } };
      const { nodeId } = await cdp.send('DOM.querySelector', {
        nodeId: root.nodeId, selector,
      }) as { nodeId: number };
      if (!nodeId) { failure = 'node-not-found'; evidence.reason = failure; return finalize(); }
      const computed = await cdp.send('CSS.getComputedStyleForNode', { nodeId }) as {
        computedStyle: { name: string; value: string }[];
      };
      evidence.before = computed.computedStyle.find(entry => entry.name === property)?.value ?? null;

      if (visuals) {
        dpr = await page.evaluate(() => window.devicePixelRatio);
        // A dynamic page is detected, not assumed: the original value must read the same twice.
        const beforeSecond = await this.readComputed(page, selector, property);
        beforeStable = beforeSecond !== null && beforeSecond === evidence.before;
        geometryBefore = await this.readGeometry(page, selector);
        if (geometryBefore) {
          beforeRect = geometryBefore.rectCss;
          clip = expandClip(beforeRect, margin, geometryBefore.document);
          beforeImage = await captureClipArtifact(page, {
            outDir: visuals.outDir,
            id: `sup_cf_${visuals.causeId}_before`,
            role: 'counterfactual-before',
            path: `supplemental/counterfactual/${visuals.causeId}-before.png`,
            clipCss: clip,
            density,
          });
          alignment = {
            basis: 'identical-clip', clipCss: clip, density,
            viewport: geometryBefore.viewport, scroll: geometryBefore.scroll,
            document: geometryBefore.document,
          };
        } else {
          failure = 'element-not-measurable';
        }
      }

      if (declaration.inline) {
        await page.evaluate(({ sel, prop, value }) => {
          const element = document.querySelector(sel) as HTMLElement | null;
          element?.style.setProperty(prop, value);
        }, { sel: selector, prop: property, value: expectedCssValue });
        evidence.applied = true;
      } else {
        // Re-locate the declaration in this fresh page: stylesheet ids are page-scoped.
        const matched = await cdp.send('CSS.getMatchedStylesForNode', { nodeId }) as any;
        let target: { styleSheetId: string; styleRange: any; declRange: any } | null = null;
        for (const entry of matched.matchedCSSRules ?? []) {
          const styleSheetId = entry.rule.style?.styleSheetId;
          if (!styleSheetId) continue;
          for (const propertyEntry of entry.rule.style?.cssProperties ?? []) {
            if (propertyEntry.implicit || !propertyEntry.range) continue;
            const covers = propertyEntry.name === property
              || (SHORTHANDS[propertyEntry.name] ?? []).includes(property);
            if (!covers) continue;
            if (String(propertyEntry.value) !== declaration.value) continue;
            target = { styleSheetId, styleRange: entry.rule.style.range, declRange: propertyEntry.range };
          }
        }
        if (!target) { failure = 'declaration-not-found-on-replay'; evidence.reason = failure; return finalize(); }
        const replaced = await this.replaceDeclarationText(
          cdp, target.styleSheetId, target.styleRange, target.declRange, property, expectedCssValue,
        );
        if (!replaced.applied) { failure = replaced.reason ?? 'not-applied'; evidence.reason = replaced.reason; return finalize(); }
        evidence.applied = true;
      }

      if (visuals) await this.settle(page, settleMs);

      const after = await page.evaluate(({ sel, prop }) => {
        const element = document.querySelector(sel);
        if (!element) return null;
        return getComputedStyle(element).getPropertyValue(prop) || null;
      }, { sel: selector, prop: property });
      evidence.after = after ?? null;
      evidence.confirmed = evidence.after !== null
        && this.sameValue(property, evidence.after, expectedCssValue);
      if (!evidence.confirmed) evidence.reason = 'value-did-not-move-to-expectation';

      if (visuals) {
        const afterSecond = await this.readComputed(page, selector, property);
        afterStable = afterSecond !== null && afterSecond === evidence.after;
        geometryAfter = await this.readGeometry(page, selector);
        afterRect = geometryAfter?.rectCss ?? null;
        if (geometryAfter && clip && beforeRect && afterRect) {
          const inside = afterRect.x >= clip.x - 0.5 && afterRect.y >= clip.y - 0.5
            && afterRect.x + afterRect.width <= clip.x + clip.width + 0.5
            && afterRect.y + afterRect.height <= clip.y + clip.height + 0.5;
          const afterClip = inside ? clip : expandClip(afterRect, margin, geometryAfter.document);
          aligned = inside;
          if (!inside && alignment) {
            alignment = {
              ...alignment,
              basis: 'separate-clips',
              clipCss: afterClip,
              scroll: geometryAfter.scroll,
              document: geometryAfter.document,
            };
          }
          afterImage = await captureClipArtifact(page, {
            outDir: visuals.outDir,
            id: `sup_cf_${visuals.causeId}_after`,
            role: 'counterfactual-after',
            path: `supplemental/counterfactual/${visuals.causeId}-after.png`,
            clipCss: afterClip,
            density,
          });
        }
      }
      return finalize();
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      evidence.reason = failure;
      return finalize();
    }
  }

  /** Numeric counterfactual (4.1.0–4.1.4 behaviour, unchanged). */
  async counterfactual(
    page: Page,
    selector: string,
    property: string,
    declaration: DeclarationInfo,
    expectedCssValue: string,
  ): Promise<CounterfactualEvidence> {
    return (await this.runCounterfactual(page, selector, property, declaration, expectedCssValue)).evidence;
  }

  /**
   * The same experiment, plus the genuine before and after captures and the outcome metadata.
   * The numeric evidence is returned separately so the report keeps its closed v4 shape.
   */
  async counterfactualWithVisuals(
    page: Page,
    selector: string,
    property: string,
    declaration: DeclarationInfo,
    expectedCssValue: string,
    visuals: CounterfactualVisualOptions,
  ): Promise<{ evidence: CounterfactualEvidence; visuals: CounterfactualVisualEntry }> {
    const result = await this.runCounterfactual(page, selector, property, declaration, expectedCssValue, visuals);
    if (!result.entry) throw new Error('counterfactualWithVisuals returned no visual entry');
    return { evidence: result.evidence, visuals: result.entry };
  }
}

interface ElementGeometry {
  rectCss: Rect;
  scroll: { x: number; y: number };
  document: { width: number; height: number };
  viewport: { width: number; height: number };
}

/** The element plus a margin, clamped to the document — the shared before/after clip. */
function expandClip(rect: Rect, margin: number, documentSize: { width: number; height: number }): Rect {
  const x = Math.max(0, Math.floor(rect.x - margin));
  const y = Math.max(0, Math.floor(rect.y - margin));
  const right = Math.min(documentSize.width, Math.ceil(rect.x + rect.width + margin));
  const bottom = Math.min(documentSize.height, Math.ceil(rect.y + rect.height + margin));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}
