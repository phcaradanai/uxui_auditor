import type { ElementHandle } from 'playwright';

export async function uniqueSelector(element: ElementHandle<Element>): Promise<string> {
  const selector = await element.evaluate(node => {
    function stable(target: Element): string | undefined {
      const candidates: string[] = [];
      if (target.id) candidates.push('#' + CSS.escape(target.id));
      const testId = target.getAttribute('data-testid');
      if (testId) candidates.push('[data-testid=' + CSS.escape(testId) + ']');
      const name = target.getAttribute('name');
      if (name) candidates.push(CSS.escape(target.localName) + '[name=' + CSS.escape(name) + ']');
      return candidates.find(candidate => {
        const matches = document.querySelectorAll(candidate);
        return matches.length === 1 && matches[0] === target;
      });
    }

    const direct = stable(node);
    if (direct) return direct;
    const path: string[] = [];
    for (let current: Element | null = node; current; current = current.parentElement) {
      const anchor = current === node ? undefined : stable(current);
      if (anchor) return [anchor, ...path].join(' > ');
      let index = 1;
      for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.localName === current.localName) index++;
      }
      const tag = CSS.escape(current.localName);
      path.unshift(current.parentElement ? `${tag}:nth-of-type(${index})` : tag);
    }
    return path.join(' > ');
  });
  await assertUniqueSelector(element, selector);
  return selector;
}

export async function assertUniqueSelector(element: ElementHandle<Element>, selector: string): Promise<1> {
  const { count, same } = await element.evaluate((node, candidate) => {
    const matches = document.querySelectorAll(candidate);
    return { count: matches.length, same: matches[0] === node };
  }, selector);
  if (count !== 1 || !same) {
    throw new Error(`Selector validation failed: ${selector} matched ${count} elements; same element: ${same}`);
  }
  return 1;
}
