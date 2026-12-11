import type { ElementHandle } from 'playwright';
import type { IdentityInfo, IdentityKind } from './contracts.js';

export interface ElementIdentity {
  /** Stable across viewports when the element carries a semantic attribute. */
  key: string;
  identity: IdentityInfo;
}

interface Attributes {
  id: string | null;
  testId: string | null;
  name: string | null;
  ariaLabel: string | null;
}

/**
 * Element identity for cross-viewport comparison.
 *
 * Prefer attributes the page author controls. A structural path is accepted only as a last
 * resort and is marked `stable: false`, because changing the layout may change the path —
 * the Studio must not claim two elements are the same without a reason.
 */
export async function elementIdentity(
  element: ElementHandle<Element>,
  selector: string,
): Promise<ElementIdentity> {
  const attributes = await element.evaluate((node): Attributes => ({
    id: node.id || null,
    testId: node.getAttribute('data-testid'),
    name: node.getAttribute('name'),
    ariaLabel: node.getAttribute('aria-label'),
  }));

  const pick = (value: string | null, kind: IdentityKind, prefix: string) =>
    value ? { key: `${prefix}:${value}`, identity: { kind, stable: true, ambiguous: false } } : null;

  return pick(attributes.id, 'id', 'id')
    ?? pick(attributes.testId, 'testid', 'testid')
    ?? pick(attributes.name, 'name', 'name')
    ?? pick(attributes.ariaLabel, 'aria-label', 'aria-label')
    ?? {
      key: `structural:${selector}`,
      identity: { kind: 'structural', stable: false, ambiguous: false },
    };
}

/**
 * Mark identities shared by more than one element in the same viewport.
 * Ambiguity is reported, never resolved by guessing.
 */
export function markAmbiguity(entries: ElementIdentity[]): void {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    counts.set(entry.key, (counts.get(entry.key) ?? 0) + 1);
  }
  for (const entry of entries) {
    if ((counts.get(entry.key) ?? 0) > 1) entry.identity.ambiguous = true;
  }
}
