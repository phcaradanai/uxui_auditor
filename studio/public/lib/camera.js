/**
 * Inspection camera.
 *
 * Owns the transform between page coordinates (the captured snapshot, in CSS px) and the
 * device window, plus the animation between viewpoints.
 *
 * Invariants:
 *  - the camera never changes a measured value; it only decides where the page is drawn;
 *  - `project()` is the single source of truth for overlay placement, so annotations cannot
 *    drift from the evidence they describe;
 *  - motion is interruptible: a new target starts from the current position;
 *  - reduced motion resolves instantly.
 */

const easeOutExpo = (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));

export class InspectionCamera {
  constructor({ reducedMotion = false } = {}) {
    this.x = 0;
    this.y = 0;
    this.z = 1;
    this.tx = 0;
    this.ty = 0;
    this.tz = 1;
    this.windowWidth = 0;
    this.windowHeight = 0;
    this.pageWidth = 1280;
    this.pageHeight = 800;
    this.reducedMotion = reducedMotion;
    this.frame = null;
    this.duration = 520;
  }

  setContext({ windowWidth, windowHeight, pageWidth, pageHeight }) {
    this.windowWidth = Math.max(1, windowWidth);
    this.windowHeight = Math.max(1, windowHeight);
    if (pageWidth) this.pageWidth = pageWidth;
    if (pageHeight) this.pageHeight = pageHeight;
  }

  get scale() {
    return this.z;
  }

  /** Page point -> window point. */
  project(point) {
    return { x: point.x * this.z + this.x, y: point.y * this.z + this.y };
  }

  /** Page rect -> window rect. */
  projectRect(rect) {
    return {
      left: rect.x * this.z + this.x,
      top: rect.y * this.z + this.y,
      width: rect.width * this.z,
      height: rect.height * this.z,
    };
  }

  clampToPage(target) {
    const pageWidth = this.pageWidth * target.z;
    const pageHeight = this.pageHeight * target.z;
    const margin = 24;
    const clampAxis = (value, content, windowSize) => {
      if (content + margin * 2 <= windowSize) return (windowSize - content) / 2;
      return Math.min(margin, Math.max(windowSize - content - margin, value));
    };
    return {
      x: clampAxis(target.x, pageWidth, this.windowWidth),
      y: clampAxis(target.y, pageHeight, this.windowHeight),
      z: target.z,
    };
  }

  /** Fill the window with the whole page. */
  fitView() {
    const z = Math.min(this.windowWidth / this.pageWidth, this.windowHeight / this.pageHeight);
    return this.clampToPage({
      z,
      x: (this.windowWidth - this.pageWidth * z) / 2,
      y: (this.windowHeight - this.pageHeight * z) / 2,
    });
  }

  /** Zoom limits are relative to the fitted page, never to a fixed absolute value. */
  get zoomBounds() {
    const fit = this.fitView().z;
    return { min: Math.max(0.05, fit * 0.5), max: Math.min(8, fit * 6) };
  }

  clampZoom(z) {
    const { min, max } = this.zoomBounds;
    return Math.max(min, Math.min(max, z));
  }

  /**
   * Centre a page rect. zoom is a multiple of the fitted page, so focusing the same element
   * feels the same whatever the captured page size is.
   */
  focusOn(rect, { zoom = 1.6 } = {}) {
    const z = this.clampZoom(this.fitView().z * zoom);
    return this.clampToPage({
      z,
      x: this.windowWidth / 2 - (rect.x + rect.width / 2) * z,
      y: this.windowHeight / 2 - (rect.y + rect.height / 2) * z,
    });
  }

  /** Absolute zoom around a window point, keeping that point stationary. */
  zoomAround(nextZoom, windowPoint) {
    const z = this.clampZoom(nextZoom);
    const ratio = z / this.z;
    return this.clampToPage({
      z,
      x: windowPoint.x - (windowPoint.x - this.x) * ratio,
      y: windowPoint.y - (windowPoint.y - this.y) * ratio,
    });
  }

  moveBy(dx, dy) {
    return this.clampToPage({ z: this.tz, x: this.tx + dx, y: this.ty + dy });
  }

  /** Jump without animating. */
  snapTo(target) {
    this.cancel();
    const clamped = this.clampToPage(target);
    this.tx = clamped.x; this.ty = clamped.y; this.tz = clamped.z;
    this.x = clamped.x; this.y = clamped.y; this.z = clamped.z;
  }

  animateTo(target, onFrame) {
    const clamped = this.clampToPage(target);
    this.tx = clamped.x; this.ty = clamped.y; this.tz = clamped.z;
    if (this.reducedMotion) {
      this.snapTo(clamped);
      onFrame?.(this);
      return;
    }
    this.start(onFrame);
  }

  isMoving() {
    return this.x !== this.tx || this.y !== this.ty || this.z !== this.tz;
  }

  start(onFrame) {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    const from = { x: this.x, y: this.y, z: this.z };
    const target = { x: this.tx, y: this.ty, z: this.tz };
    if (from.x === target.x && from.y === target.y && from.z === target.z) return;
    const began = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - began) / this.duration);
      const eased = easeOutExpo(t);
      this.x = from.x + (target.x - from.x) * eased;
      this.y = from.y + (target.y - from.y) * eased;
      this.z = from.z + (target.z - from.z) * eased;
      onFrame?.(this);
      this.frame = t < 1 ? requestAnimationFrame(step) : null;
    };
    this.frame = requestAnimationFrame(step);
  }

  cancel() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  /** CSS transform for the page layer. */
  get transform() {
    return `translate3d(${this.x}px, ${this.y}px, 0) scale(${this.z})`;
  }
}
