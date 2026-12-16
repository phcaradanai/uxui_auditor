/**
 * Inspection camera.
 *
 * Owns the transform between page coordinates (the captured snapshot, in CSS px) and the
 * device window, plus the animation between viewpoints.
 *
 * Coordinate contract (this is the part that went wrong in Phase 4.1):
 *
 *   pageCss ──(× scale)──► windowCss        the page layer is laid out at pageCss size and
 *                                            the camera scales it exactly once.
 *   windowCss ──(device fit)──► stageCss     the window is itself placed in the stage.
 *
 * Overlays live in windowCss and are positioned with projectRect(), so they sit exactly on
 * the pixels they describe. Nothing is scaled twice.
 *
 * Presentation modes:
 *   overview — the whole document fits the window.
 *   viewport — the recorded viewport (e.g. 375×812) fits the window, so the page is shown at
 *              its real size and clipped to a device-shaped window, like a browser.
 *   focus    — the selected element is framed inside the *safe* area (the part of the window
 *              that the inspector and rail do not cover).
 *
 * Invariants: the camera never changes a measured value; motion is interruptible; reduced
 * motion resolves instantly.
 */

const easeOutExpo = (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));

export const MODES = ['overview', 'viewport', 'focus'];

export class InspectionCamera {
  constructor({ reducedMotion = false } = {}) {
    this.x = 0;
    this.y = 0;
    this.z = 1;
    this.tx = 0;
    this.ty = 0;
    this.tz = 1;
    this.windowWidth = 1;
    this.windowHeight = 1;
    this.pageWidth = 1280;
    this.pageHeight = 800;
    this.viewportWidth = 1280;
    this.viewportHeight = 800;
    this.safe = { left: 0, right: 0, top: 0, bottom: 0 };
    this.mode = 'viewport';
    this.reducedMotion = reducedMotion;
    this.frame = null;
    this.duration = 520;
    /**
     * Resolution-aware magnification (Phase 4.1.5).
     *
     * `sourceDensity` is the raster detail of the asset currently painted in the page layer:
     * 1 for a canonical DPR-1 capture, 2 for supplemental 2x evidence. `displayDpr` is the pixel
     * ratio of the display the Studio is on. A raster pixel is painted across `z * displayDpr /
     * sourceDensity` device pixels, so `z = sourceDensity / displayDpr` is the zoom at which one
     * raster pixel maps to exactly one device pixel. The guided cap is derived from that — never
     * from taste — and never below the historical 1x cap, so canonical evidence behaves as before.
     */
    this.sourceDensity = 1;
    this.displayDpr = 1;
  }

  setSourceDensity(density) {
    const value = Number(density);
    this.sourceDensity = Number.isFinite(value) && value > 0 ? value : 1;
  }

  /** The highest CSS zoom at which the displayed asset still carries native raster detail. */
  get usefulMaxScale() {
    const display = Number.isFinite(this.displayDpr) && this.displayDpr > 0 ? this.displayDpr : 1;
    return Math.max(1, Math.min(4, this.sourceDensity / display));
  }

  setContext({ windowWidth, windowHeight, pageWidth, pageHeight, viewportWidth, viewportHeight, safe, mode, sourceDensity, displayDpr }) {
    this.windowWidth = Math.max(1, windowWidth);
    this.windowHeight = Math.max(1, windowHeight);
    if (pageWidth) this.pageWidth = pageWidth;
    if (pageHeight) this.pageHeight = pageHeight;
    if (viewportWidth) this.viewportWidth = viewportWidth;
    if (viewportHeight) this.viewportHeight = viewportHeight;
    if (safe) this.safe = { ...this.safe, ...safe };
    if (mode) this.mode = mode;
    if (Number.isFinite(sourceDensity) && sourceDensity > 0) this.sourceDensity = sourceDensity;
    if (Number.isFinite(displayDpr) && displayDpr > 0) this.displayDpr = displayDpr;
  }

  get scale() {
    return this.z;
  }

  /** The window minus whatever chrome covers it: the area the user can actually see. */
  get safeBox() {
    const left = Math.min(this.windowWidth - 1, Math.max(0, this.safe.left));
    const right = Math.min(this.windowWidth - left - 1, Math.max(0, this.safe.right));
    const top = Math.min(this.windowHeight - 1, Math.max(0, this.safe.top));
    const bottom = Math.min(this.windowHeight - top - 1, Math.max(0, this.safe.bottom));
    return {
      left,
      top,
      width: this.windowWidth - left - right,
      height: this.windowHeight - top - bottom,
    };
  }

  project(point) {
    return { x: point.x * this.z + this.x, y: point.y * this.z + this.y };
  }

  projectRect(rect) {
    return {
      left: rect.x * this.z + this.x,
      top: rect.y * this.z + this.y,
      width: rect.width * this.z,
      height: rect.height * this.z,
    };
  }

  /** Inverse mapping, used by hit-testing on the stage. */
  unproject(point) {
    return { x: (point.x - this.x) / this.z, y: (point.y - this.y) / this.z };
  }

  clampToPage(target) {
    const contentWidth = this.pageWidth * target.z;
    const contentHeight = this.pageHeight * target.z;
    const margin = 16;
    // Keep at least a sliver of the page inside the window on the scrollable axis, and centre
    // it inside the *safe* box when it fits — never behind the inspector or the rail.
    const safe = this.safeBox;
    const axis = (value, content, safeStart, safeSize, windowSize) => {
      if (content + margin * 2 <= windowSize) {
        if (content <= safeSize) return safeStart + (safeSize - content) / 2;
        return Math.max(safeStart + margin, Math.min(safeStart + safeSize - content - margin, value));
      }
      return Math.min(margin, Math.max(windowSize - content - margin, value));
    };
    return {
      x: axis(target.x, contentWidth, safe.left, safe.width, this.windowWidth),
      y: axis(target.y, contentHeight, safe.top, safe.height, this.windowHeight),
      z: target.z,
    };
  }

  /** Scale at which the whole document fits the window. */
  get documentFitScale() {
    return Math.min(this.windowWidth / this.pageWidth, this.windowHeight / this.pageHeight);
  }

  /** Scale at which the recorded viewport fits the window — the page at real size. */
  get viewportFitScale() {
    return Math.min(this.windowWidth / this.viewportWidth, this.windowHeight / this.viewportHeight);
  }

  get zoomBounds() {
    const base = this.mode === 'overview' ? this.documentFitScale : this.viewportFitScale;
    return { min: Math.max(0.05, base * 0.4), max: Math.min(12, base * 8) };
  }

  clampZoom(z) {
    const { min, max } = this.zoomBounds;
    return Math.max(min, Math.min(max, z));
  }

  /** Whole document. */
  overviewTarget() {
    const z = this.documentFitScale;
    return this.clampToPage({
      z,
      x: (this.windowWidth - this.pageWidth * z) / 2,
      y: (this.windowHeight - this.pageHeight * z) / 2,
    });
  }

  /** The recorded viewport, top-aligned like a freshly loaded page. */
  viewportTarget() {
    const z = this.clampZoom(this.viewportFitScale);
    return {
      z,
      x: (this.windowWidth - this.pageWidth * z) / 2,
      y: 0,
    };
  }

  /**
   * Frame a page rect so it occupies `fraction` of the safe box on its limiting axis.
   *
   * Proportional framing: a 36 px button gets a large zoom, a page-wide container gets a
   * small one, and neither is forced to a fixed percentage of the stage. The element is
   * centred inside the safe box, so the inspector never covers it.
   */
  focusTarget(rect, { zoom = null, fraction = 0.5, maxScale = null, safe = this.safeBox } = {}) {
    const fitScale = Math.min(
      (safe.width * fraction) / Math.max(rect.width, 1),
      (safe.height * fraction) / Math.max(rect.height, 1),
    );
    // `maxScale` caps magnification without touching the proportional framing: a guided beat
    // uses it so it never upscales a 1× capture (no invented detail), while an explicit zoom
    // by the user stays unbounded.
    const capped = maxScale === null ? fitScale : Math.min(fitScale, maxScale);
    const z = this.clampZoom(zoom ? this.viewportFitScale * zoom : capped);
    const targetX = safe.left + safe.width / 2;
    const targetY = safe.top + safe.height / 2;
    return this.clampToPage({
      z,
      x: targetX - (rect.x + rect.width / 2) * z,
      y: targetY - (rect.y + rect.height / 2) * z,
    });
  }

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
    return Math.abs(this.x - this.tx) > 0.01 || Math.abs(this.y - this.ty) > 0.01
      || Math.abs(this.z - this.tz) > 0.0001;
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

  /** CSS transform for the page layer, which is laid out at pageCss size. */
  get transform() {
    return `translate3d(${this.x.toFixed(2)}px, ${this.y.toFixed(2)}px, 0) scale(${this.z.toFixed(4)})`;
  }
}
