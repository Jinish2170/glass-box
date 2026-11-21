// The line between the 3D scene and the HUD. The scene owns the camera and the scroll; the HUD owns every word and
// control. Each frame the scene says where each label's anchor is on screen and how far through the page it is, and
// the HUD's elements move themselves. No React state changes per frame.

export type AnchorUpdate = (x: number, y: number, opacity: number) => void;
export type ScrollUpdate = (centerPx: number) => void;

export interface PageExtent {
  totalPx: number;
  /** The readable window's height, and how far it reaches above the middle of the stage, in page pixels. */
  visiblePx: number;
  above: number;
}

export class StageBus {
  private anchors = new Map<string, AnchorUpdate>();
  private scrolls = new Set<ScrollUpdate>();
  private extents = new Set<(e: PageExtent | null) => void>();
  private seeker: ((px: number) => void) | null = null;
  private extent: PageExtent | null = null;

  /** A HUD label listens for where its anchor is. */
  anchor(id: string, update: AnchorUpdate): () => void {
    this.anchors.set(id, update);
    return () => {
      if (this.anchors.get(id) === update) this.anchors.delete(id);
    };
  }
  /** The scene places one anchor. */
  place(id: string, x: number, y: number, opacity: number): void {
    this.anchors.get(id)?.(x, y, opacity);
  }

  onScroll(update: ScrollUpdate): () => void {
    this.scrolls.add(update);
    return () => void this.scrolls.delete(update);
  }
  scrolled(centerPx: number): void {
    for (const s of this.scrolls) s(centerPx);
  }

  onExtent(update: (e: PageExtent | null) => void): () => void {
    this.extents.add(update);
    update(this.extent);
    return () => void this.extents.delete(update);
  }
  setExtent(extent: PageExtent | null): void {
    this.extent = extent;
    for (const e of this.extents) e(extent);
  }

  /** The scene hands over its scroll control, so the rail can jump. */
  setSeeker(seek: ((px: number) => void) | null): void {
    this.seeker = seek;
  }
  seek(px: number): void {
    this.seeker?.(px);
  }
}
