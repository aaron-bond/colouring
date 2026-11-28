// Undo/redo by copy-on-write tiles (TECHNICAL-DESIGN.md 9.1).
//
// The colour layer is split into TILE x TILE tiles. Before an operation
// first changes a tile, `touch()` copies that tile's current pixels. The
// copies taken during one operation form one undo entry. Undo swaps those
// tiles back in (keeping what it replaced as the redo entry), and redo
// does the reverse. Memory therefore scales with what an operation
// actually touched, not with the size of the document, and the oldest
// entries are dropped once the stack goes over its byte budget.
//
// Generic over the pixel store so it can be unit tested without a
// canvas: production uses a CanvasRenderingContext2D surface. One history
// can cover several same-sized layers (the fill layer and the colour
// layer): each tile copy remembers which layer it came from.
//
// A step can also be a change that isn't pixels (an ink line added to
// the blank page): `record()` takes a pair of functions that undo and
// redo it, so it sits in the same undo order as the strokes and fills.

export const TILE = 256;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Reads and writes rectangles of pixels. `T` is whatever holds a copy
// (ImageData in production).
export interface PixelSurface<T> {
  readonly width: number;
  readonly height: number;
  read(rect: Rect): T;
  write(pixels: T, x: number, y: number): void;
  bytes(pixels: T): number;
}

export interface Size {
  width: number;
  height: number;
}

// Keys of the tiles that `rect` overlaps, on a surface of `size`. A key
// is row * columns + column.
export function tileKeysIn(rect: Rect, size: Size): number[] {
  const cols = Math.ceil(size.width / TILE);
  const rows = Math.ceil(size.height / TILE);
  const x0 = Math.max(0, Math.floor(rect.x / TILE));
  const y0 = Math.max(0, Math.floor(rect.y / TILE));
  const x1 = Math.min(cols - 1, Math.floor((rect.x + rect.width - 1) / TILE));
  const y1 = Math.min(rows - 1, Math.floor((rect.y + rect.height - 1) / TILE));
  const keys: number[] = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) keys.push(ty * cols + tx);
  }
  return keys;
}

// The rectangle a tile key covers, cut short at the surface's edges.
export function tileRect(key: number, size: Size): Rect {
  const cols = Math.ceil(size.width / TILE);
  const x = (key % cols) * TILE;
  const y = Math.floor(key / cols) * TILE;
  return { x, y, width: Math.min(TILE, size.width - x), height: Math.min(TILE, size.height - y) };
}

// A change that isn't pixels, already made when it's recorded.
export interface Reversible {
  undo(): void;
  redo(): void;
}

interface Entry<T> {
  // Tile key and layer -> copy of that tile (see slot()).
  tiles: Map<number, { layer: number; rect: Rect; pixels: T }>;
  bytes: number;
  action?: Reversible;
}

export class TileHistory<T> {
  private undoStack: Entry<T>[] = [];
  private redoStack: Entry<T>[] = [];
  private current: Entry<T> | null = null;
  private readonly surfaces: PixelSurface<T>[];

  constructor(
    // One surface, or several layers of the same size.
    surfaces: PixelSurface<T> | PixelSurface<T>[],
    // Total bytes kept across the undo and redo stacks.
    private readonly budgetBytes: number,
  ) {
    this.surfaces = Array.isArray(surfaces) ? surfaces : [surfaces];
  }

  private get size(): Size {
    return this.surfaces[0];
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  get totalBytes(): number {
    const sum = (stack: Entry<T>[]) => stack.reduce((n, e) => n + e.bytes, 0);
    return sum(this.undoStack) + sum(this.redoStack);
  }

  // Starts an operation. Must be followed by commit() or cancel().
  begin(): void {
    this.current = { tiles: new Map(), bytes: 0 };
  }

  // Call before changing pixels inside `rect`: copies every tile it
  // overlaps that this operation hasn't copied yet.
  touch(rect: Rect, layer = 0): void {
    for (const key of tileKeysIn(rect, this.size)) this.touchTile(key, layer);
  }

  // Copies one tile (by key, see tileKeysIn) of one layer, if this
  // operation hasn't yet.
  touchTile(key: number, layer = 0): void {
    const entry = this.current;
    if (!entry) throw new Error('TileHistory.touch() outside begin()/commit()');
    const slot = key * this.surfaces.length + layer;
    if (entry.tiles.has(slot)) return;
    const surface = this.surfaces[layer];
    const rect = tileRect(key, surface);
    const pixels = surface.read(rect);
    entry.tiles.set(slot, { layer, rect, pixels });
    entry.bytes += surface.bytes(pixels);
  }

  commit(): void {
    const entry = this.current;
    this.current = null;
    if (!entry || entry.tiles.size === 0) return;
    this.undoStack.push(entry);
    this.redoStack = [];
    this.enforceBudget();
  }

  // Records a change that isn't pixels as one undo step. `bytes` is a
  // rough size, counted against the budget.
  record(action: Reversible, bytes = 0): void {
    this.current = null;
    this.undoStack.push({ tiles: new Map(), bytes, action });
    this.redoStack = [];
    this.enforceBudget();
  }

  // Abandons the operation. The caller is responsible for not having
  // changed any pixels (e.g. a stroke cancelled before it was committed).
  cancel(): void {
    this.current = null;
  }

  undo(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.redoStack.push(this.swap(entry));
    return true;
  }

  redo(): boolean {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.undoStack.push(this.swap(entry));
    this.enforceBudget();
    return true;
  }

  // Abandons the operation and puts back every tile it touched, leaving
  // the undo and redo stacks as they were.
  rollback(): void {
    const entry = this.current;
    this.current = null;
    if (!entry) return;
    for (const { layer, rect, pixels } of entry.tiles.values()) this.surfaces[layer].write(pixels, rect.x, rect.y);
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.current = null;
  }

  // Writes the entry's tiles back, returning the entry that undoes that.
  private swap(entry: Entry<T>): Entry<T> {
    if (entry.action) {
      const { undo, redo } = entry.action;
      undo();
      return { tiles: new Map(), bytes: entry.bytes, action: { undo: redo, redo: undo } };
    }
    const opposite: Entry<T> = { tiles: new Map(), bytes: 0 };
    for (const [slot, { layer, rect, pixels }] of entry.tiles) {
      const surface = this.surfaces[layer];
      const now = surface.read(rect);
      opposite.tiles.set(slot, { layer, rect, pixels: now });
      opposite.bytes += surface.bytes(now);
      surface.write(pixels, rect.x, rect.y);
    }
    return opposite;
  }

  // Drops the oldest undo entries (then redo entries) until within budget.
  // The newest undo entry is always kept, even if it alone is over budget.
  private enforceBudget(): void {
    while (this.totalBytes > this.budgetBytes && this.undoStack.length > 1) {
      this.undoStack.shift();
    }
    while (this.totalBytes > this.budgetBytes && this.redoStack.length > 0) {
      this.redoStack.shift();
    }
  }
}

// The production surface: a 2D canvas context.
export function canvasSurface(ctx: CanvasRenderingContext2D): PixelSurface<ImageData> {
  return {
    width: ctx.canvas.width,
    height: ctx.canvas.height,
    read: (r) => ctx.getImageData(r.x, r.y, r.width, r.height),
    write: (pixels, x, y) => ctx.putImageData(pixels, x, y),
    bytes: (pixels) => pixels.data.byteLength,
  };
}
