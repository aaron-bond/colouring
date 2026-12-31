import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AppUpdates } from '../core/app-updates';
import { CatalogueService, Picture, documentSize } from '../core/catalogue.service';
import { flatten } from '../core/export';
import { DEFAULT_PAINT, PAINTS, Paint, inTin, plateLabel } from '../core/field-guide';
import { lineArtWalls } from '../core/line-art';
import { BrushId, ERASER, FIXED_PRESSURE, MARKER, PAINT, PENCIL, SIZE_FRACTIONS } from '../engine/brush';
import { withRecent } from '../engine/colour';
import { Diagnostics, megabytes } from '../engine/diagnostics';
import { ColourDocument } from '../engine/document';
import { INK_COLOUR, INK_SCREEN, InkOptions, inkOptions, pathData, shapeLine } from '../engine/ink';
import { InputAction, InputMachine, PointerSample } from '../engine/input';
import { NUMBER_PX, NumberSheet, coveredSpots, parseSheet, scaleToShow, spotsFor } from '../engine/numbers';
import { PointSmoother } from '../engine/smoothing';
import { Insets, NO_INSETS, Point, Size, View, clampPan, fitView, panBy, pinchView, toDoc, zoomAt } from '../engine/viewport';
import { Finished } from '../finished/finished';
import { ColourSheet } from './colour-sheet';
import { DebugReadout, PaintTuning, PencilTuning, ReadoutLine } from './debug-readout';

// The colouring screen (TECHNICAL-DESIGN.md 3, 5, 6), in the C1 theme. A
// thin shell: it turns DOM events into engine calls and keeps the page
// transform up to date. "Finished" opens over it (see finished.ts), and
// leaving with colour on the page asks first, as nothing is saved yet.

// Room left between the controls and a fitted page.
const FIT_GAP = 12;
// The size presets' dots on the tool roll, in px.
const DOT_SIZES = [6, 10, 14, 20, 26];
// With Fill, a touch that moves less than this (screen px) is a tap.
const TAP_SLOP = 16;
// A tap this close (screen px) to a shape, on a line say, fills it.
const FILL_REACH = 14;
// Recent colours are kept on the device (a small preference, not work).
const RECENTS_KEY = 'colouring.recentColours';

// 'line' (ink lines) is offered on the blank page only.
export type Tool = BrushId | 'fill' | 'line';

// A colour in the tin; with paint by numbers on, the picture's palette
// carries its numbers.
export interface TinPaint extends Paint {
  n?: number;
}

// A paint-by-numbers spot as drawn: document px, and the zoom it needs.
interface ShownSpot {
  x: number;
  y: number;
  n: number;
  minScale: number;
}

@Component({
  selector: 'app-colouring',
  imports: [RouterLink, ColourSheet, DebugReadout, Finished],
  templateUrl: './colouring.html',
  styleUrl: './colouring.css',
})
export class Colouring {
  // Route parameters (component input binding).
  readonly pictureId = input.required<string>();

  private readonly stageRef = viewChild.required<ElementRef<HTMLDivElement>>('stage');
  private readonly pageRef = viewChild.required<ElementRef<HTMLDivElement>>('page');
  private readonly fillRef = viewChild.required<ElementRef<HTMLCanvasElement>>('fillCanvas');
  private readonly colourRef = viewChild.required<ElementRef<HTMLCanvasElement>>('colourCanvas');
  private readonly wetRef = viewChild.required<ElementRef<HTMLCanvasElement>>('wetCanvas');
  private readonly inkDraftRef = viewChild<ElementRef<SVGPathElement>>('inkDraft');
  private readonly numbersRef = viewChild<ElementRef<SVGSVGElement>>('numbersLayer');
  private readonly injector = inject(Injector);
  private readonly topBarRef = viewChild.required<ElementRef<HTMLElement>>('topBar');
  private readonly toolRollRef = viewChild.required<ElementRef<HTMLElement>>('toolRoll');
  private readonly paintTinRef = viewChild.required<ElementRef<HTMLElement>>('paintTin');
  private readonly leaveDialogRef = viewChild.required<ElementRef<HTMLDialogElement>>('leaveDialog');

  private readonly catalogue = inject(CatalogueService);
  private readonly router = inject(Router);
  private readonly updates = inject(AppUpdates);

  protected readonly picture = signal<Picture | null>(null);
  protected readonly docSize = signal<Size | null>(null);
  protected readonly tool = signal<Tool>('pencil');
  protected readonly sizeIndex = signal(2);
  protected readonly sizes = SIZE_FRACTIONS.map((_, i) => i);
  protected readonly dotSizes = DOT_SIZES;
  protected readonly paint = signal<Paint>(DEFAULT_PAINT);
  // Paint by numbers (engine/numbers.ts): the picture's sheet, if it has
  // one, its spots, and which have colour over them.
  protected readonly numberSheet = signal<NumberSheet | null>(null);
  protected readonly numbersOn = signal(false);
  protected readonly numberSpots = signal<ShownSpot[]>([]);
  protected readonly covered = signal<Uint8Array>(new Uint8Array(0));
  private readonly numberPaints = computed<TinPaint[]>(() =>
    (this.numberSheet()?.palette ?? []).map((p, i) => ({ name: p.name, hex: p.hex.toUpperCase(), n: i + 1 })),
  );
  // The tin: the picture's numbered palette while paint by numbers is on.
  protected readonly paints = computed<TinPaint[]>(() => (this.numbersOn() ? this.numberPaints() : PAINTS));
  // The current colour's number, which is ringed on the page.
  protected readonly selectedNumber = computed(() =>
    this.numbersOn() ? (this.numberPaints().find((p) => p.hex === this.paint().hex.toUpperCase())?.n ?? 0) : 0,
  );
  protected readonly paintLabel = computed(() =>
    this.selectedNumber() ? `${this.selectedNumber()} · ${this.paint().name}` : this.paint().name,
  );
  // Which spots are hidden for want of room at the current zoom.
  private numbersSmall: Uint8Array = new Uint8Array(0);
  // Colours used lately that aren't in the tin, newest first.
  protected readonly recents = signal<string[]>(loadRecents());
  protected readonly sheetOpen = signal(false);
  protected readonly blank = computed(() => this.picture()?.category === 'blank');
  // The ink lines as SVG path data, and how they're drawn.
  protected readonly inkPaths = signal<string[]>([]);
  protected readonly inkWidth = signal(0);
  protected readonly inkColour = INK_COLOUR;
  protected readonly plateNo = computed(() => plateLabel(this.picture()?.plate ?? 0).toLowerCase());
  protected readonly zoomPercent = signal(100);
  protected readonly finishedOpen = signal(false);
  protected readonly finishedPng = signal<Blob | null>(null);
  protected readonly canUndo = signal(false);
  protected readonly canRedo = signal(false);
  protected readonly showDebug = signal(false);
  protected readonly readout = signal<ReadoutLine[]>([]);
  protected readonly copyStatus = signal('tap to copy report');
  protected readonly fingersDraw = signal(false);
  // Off: the filter's lag was felt on the tablet, and the raw path is
  // steady enough (TECHNICAL-DESIGN.md 7).
  protected readonly smoothing = signal(false);
  protected readonly tuning = signal<PencilTuning>({
    sizeMin: PENCIL.sizeMin,
    opacityMin: PENCIL.opacityMin,
    opacityMax: PENCIL.opacityMax,
    gamma: PENCIL.gamma,
  });
  protected readonly paintTuning = signal<PaintTuning>({
    strokeAlpha: PAINT.strokeAlpha!,
    softness: PAINT.softness!,
    sizeMin: PAINT.sizeMin,
  });

  protected readonly inkTuning = signal<InkOptions>({ ...INK_SCREEN });

  private doc: ColourDocument | null = null;
  private readonly input = new InputMachine();
  private readonly diagnostics = new Diagnostics();
  private smoother: PointSmoother | null = null;
  private stage: Size = { width: 1, height: 1 };
  private stageLeft = 0;
  private stageTop = 0;
  private view: View = { scale: 1, tx: 0, ty: 0 };
  private viewDirty = false;
  // True until the person zooms or pans: a resize then refits the page.
  private fitted = true;
  private pinchStart: { view: View; a: Point; b: Point } | null = null;
  // The stage area covered by the controls.
  private insets: Insets = NO_INSETS;
  // Colour has been put down since the picture opened.
  private dirty = false;
  // Leaving was already confirmed (from the Finished screen).
  private leaving = false;
  private resolveLeave: ((leave: boolean) => void) | null = null;
  // A touch with Fill: where it started and how far it has wandered.
  private fillTap: { at: PointerSample; moved: number } | null = null;
  // The line art's walls, rasterised after the picture opens.
  private lineArt: Promise<void> | null = null;
  private lastFill = '-';
  private lastNumbers = '-';
  // The ink line being drawn: its points so far (document px), and the
  // preview's path data.
  private inkRaw: Point[] | null = null;
  private inkDraft = '';

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const stageEl = this.stageRef().nativeElement;
      const resize = new ResizeObserver(() => this.measureStage());
      resize.observe(stageEl);
      this.measureStage();

      const blockGesture = (e: Event) => e.preventDefault();
      document.addEventListener('gesturestart', blockGesture);
      const onKey = (e: KeyboardEvent) => this.onKey(e);
      window.addEventListener('keydown', onKey);
      window.addEventListener('keyup', onKey);
      const onBlur = () => this.apply(this.input.reset());
      window.addEventListener('blur', onBlur);
      const onVisibility = () => this.diagnostics.log(document.hidden ? 'page hidden' : 'page visible');
      document.addEventListener('visibilitychange', onVisibility);
      // Closing or reloading the tab with colour on the page: the browser asks.
      const onBeforeUnload = (e: BeforeUnloadEvent) => {
        if (this.dirty && !this.leaving) e.preventDefault();
      };
      window.addEventListener('beforeunload', onBeforeUnload);

      let raf = 0;
      let last = performance.now();
      const frame = (now: number) => {
        this.diagnostics.frame(now - last, !document.hidden);
        last = now;
        if (this.viewDirty) this.applyView();
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      const readoutTimer = setInterval(() => this.showDebug() && this.updateReadout(), 250);
      // Snapshots run with the readout closed too, so opening it later
      // still has the history.
      const snapshotTimer = setInterval(() => !document.hidden && this.snapshot(), 5000);

      destroyRef.onDestroy(() => {
        resize.disconnect();
        document.removeEventListener('gesturestart', blockGesture);
        window.removeEventListener('keydown', onKey);
        window.removeEventListener('keyup', onKey);
        window.removeEventListener('blur', onBlur);
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('beforeunload', onBeforeUnload);
        cancelAnimationFrame(raf);
        clearInterval(readoutTimer);
        clearInterval(snapshotTimer);
      });

      void this.load();
    });
  }

  // ---- Loading -------------------------------------------------------------

  private async load(): Promise<void> {
    const picture = await this.catalogue.byId(this.pictureId()).catch(() => undefined);
    if (!picture) {
      void this.router.navigate(['/'], { replaceUrl: true });
      return;
    }
    const svg = await fetch(picture.svg).then((res) => res.text());
    const size = documentSize(svg, picture.docLongSide);
    const doc = new ColourDocument(
      { fill: this.fillRef().nativeElement, colour: this.colourRef().nativeElement, wet: this.wetRef().nativeElement },
      size,
    );
    this.doc = doc;
    doc.onInkChange = (lines) => this.inkPaths.set(lines.map(pathData));
    this.inkWidth.set(doc.inkWidth);
    const page = this.pageRef().nativeElement;
    page.style.width = `${size.width}px`;
    page.style.height = `${size.height}px`;
    this.picture.set(picture);
    this.docSize.set(size);
    this.diagnostics.log(`opened ${picture.id} · document ${size.width}×${size.height}`);
    this.fit();
    this.applyView();
    // Fill needs the lines as walls; drawing doesn't wait for them.
    const t0 = performance.now();
    if (picture.numbers) void this.loadNumbers(picture.numbers, size);
    this.lineArt = lineArtWalls(picture.svg, size)
      .then((walls) => {
        doc.setLineArt(walls);
        this.diagnostics.log(`line art ready for fill in ${Math.round(performance.now() - t0)} ms`);
      })
      .catch((err: unknown) => this.diagnostics.log(`line art failed: ${String(err)}`));
  }

  private async loadNumbers(url: string, size: Size): Promise<void> {
    try {
      const sheet = parseSheet(await fetch(url).then((res) => res.json()));
      this.numberSpots.set(spotsFor(sheet, size).map((s) => ({ x: s.x, y: s.y, n: s.n, minScale: scaleToShow(s) })));
      this.numberSheet.set(sheet);
      this.diagnostics.log(`paint by numbers: ${sheet.spots.length} areas, ${sheet.palette.length} colours`);
    } catch (err) {
      this.diagnostics.log(`paint by numbers failed: ${String(err)}`);
    }
  }

  // ---- Pointer input -------------------------------------------------------

  protected onPointerDown(e: PointerEvent): void {
    if (!this.doc) return;
    e.preventDefault();
    // Touching the page puts the colour sheet away.
    this.sheetOpen.set(false);
    try {
      this.stageRef().nativeElement.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events (tests) have no real pointer to capture.
    }
    this.measureStageOrigin();
    this.apply(this.input.down(this.sample(e)));
  }

  protected onPointerMove(e: PointerEvent): void {
    if (!this.doc) return;
    const coalesced = e.getCoalescedEvents?.() ?? [];
    const events = coalesced.length > 0 ? coalesced : [e];
    const samples = events.map((c) => this.sample(c, e.pointerId, e.pointerType));
    if (this.input.mode !== 'idle') e.preventDefault();
    this.apply(this.input.move(e.pointerId, samples));
  }

  protected onPointerUp(e: PointerEvent): void {
    this.apply(this.input.up(e.pointerId));
  }

  protected onWheel(e: WheelEvent): void {
    if (!this.doc) return;
    e.preventDefault();
    this.measureStageOrigin();
    // A trackpad pinch arrives as ctrl+wheel; a plain wheel zooms too.
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    const anchor = { x: e.clientX - this.stageLeft, y: e.clientY - this.stageTop };
    this.setView(zoomAt(this.view, factor, anchor, this.doc.size, this.stage));
  }

  private sample(e: PointerEvent, id = e.pointerId, type = e.pointerType): PointerSample {
    const kind = type === 'pen' ? 'pen' : type === 'mouse' ? 'mouse' : 'touch';
    return {
      id,
      kind,
      x: e.clientX - this.stageLeft,
      y: e.clientY - this.stageTop,
      pressure: e.pressure,
      time: e.timeStamp,
      button: e.button,
    };
  }

  // Only a pen has real pressure; touch and mouse draw at a fixed value.
  private pressureOf(s: PointerSample): number {
    return s.kind === 'pen' ? Math.max(0.05, s.pressure) : FIXED_PRESSURE;
  }

  private toDocPoint(s: PointerSample): Point {
    const p = this.smoother ? this.smoother.next(s, s.time) : s;
    return toDoc(this.view, p);
  }

  private apply(actions: InputAction[]): void {
    const doc = this.doc;
    if (!doc) return;
    for (const action of actions) {
      switch (action.type) {
        case 'pen-mode':
          this.diagnostics.log('pen seen: pen mode on');
          break;
        case 'stroke-start': {
          const s = action.sample;
          this.updates.markBusy();
          const tool = this.tool();
          if (tool === 'fill') {
            this.fillTap = { at: s, moved: 0 };
            break;
          }
          if (tool === 'line') {
            const p = toDoc(this.view, s);
            this.inkRaw = [p];
            this.drawInkDraft(`M${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
            break;
          }
          this.smoother = this.smoothing() ? new PointSmoother() : null;
          const brush =
            tool === 'eraser'
              ? ERASER
              : tool === 'marker'
                ? MARKER
                : tool === 'paint'
                  ? { ...PAINT, ...this.paintTuning() }
                  : { ...PENCIL, ...this.tuning() };
          const pressure = this.pressureOf(s);
          doc.beginStroke(brush, this.paint().hex, this.sizeIndex(), this.toDocPoint(s), pressure);
          this.diagnostics.strokeStart(s.kind, tool, pressure);
          break;
        }
        case 'stroke-move': {
          const tap = this.fillTap;
          if (tap) {
            for (const s of action.samples) tap.moved = Math.max(tap.moved, Math.hypot(s.x - tap.at.x, s.y - tap.at.y));
            break;
          }
          if (this.inkRaw) {
            let d = this.inkDraft;
            for (const s of action.samples) {
              const p = toDoc(this.view, s);
              this.inkRaw.push(p);
              d += ` L${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
            }
            this.drawInkDraft(d);
            break;
          }
          const t0 = performance.now();
          const pressures = action.samples.map((s) => this.pressureOf(s));
          doc.extendStroke(action.samples.map((s, i) => ({ at: this.toDocPoint(s), pressure: pressures[i] })));
          this.diagnostics.strokeEvent(pressures, performance.now() - t0);
          break;
        }
        case 'stroke-end': {
          const tap = this.fillTap;
          if (tap) {
            this.fillTap = null;
            // A drag with Fill does nothing: only a tap aims a fill.
            if (tap.moved < TAP_SLOP) void this.fillAt(tap.at);
            break;
          }
          if (this.inkRaw) {
            this.endLine(this.inkRaw);
            break;
          }
          const t0 = performance.now();
          doc.endStroke();
          this.dirty = true;
          if (this.tool() !== 'eraser') this.used(this.paint().hex);
          this.diagnostics.strokeEnd('committed', performance.now() - t0, this.undoText());
          this.refreshHistory();
          break;
        }
        case 'stroke-cancel':
          if (this.fillTap) {
            this.fillTap = null;
            break;
          }
          if (this.inkRaw) {
            this.inkRaw = null;
            this.drawInkDraft('');
            break;
          }
          doc.cancelStroke();
          this.diagnostics.strokeEnd('cancelled', 0, this.undoText());
          break;
        case 'pinch-start':
          this.diagnostics.log('pinch');
          this.pinchStart = { view: { ...this.view }, a: action.a, b: action.b };
          break;
        case 'pinch-move':
          if (this.pinchStart) {
            const { view, a, b } = this.pinchStart;
            this.setView(pinchView(view, a, b, action.a, action.b, doc.size, this.stage));
          }
          break;
        case 'pan':
          this.setView(panBy(this.view, action.dx, action.dy, doc.size, this.stage));
          break;
        case 'gesture-end':
          this.pinchStart = null;
          break;
      }
    }
  }

  // The freehand stroke becomes a smooth ink line (engine/ink.ts).
  private endLine(raw: Point[]): void {
    const doc = this.doc!;
    this.inkRaw = null;
    const t0 = performance.now();
    const line = shapeLine(raw, inkOptions(this.view.scale, this.inkTuning()), doc.inkLines, doc.size);
    this.drawInkDraft('');
    if (!line) {
      this.diagnostics.log('line: too short, dropped');
      return;
    }
    doc.addLine(line);
    this.dirty = true;
    this.refreshHistory();
    const ms = performance.now() - t0;
    this.diagnostics.log(
      `line: ${raw.length} points → ${line.points.length}${line.closed ? ', closed' : ''} in ${ms.toFixed(1)} ms · ${this.undoText()}`,
    );
  }

  private drawInkDraft(d: string): void {
    this.inkDraft = d;
    this.inkDraftRef()?.nativeElement.setAttribute('d', d);
  }

  // Fills the shape under a tap with the current colour.
  private async fillAt(s: PointerSample): Promise<void> {
    const doc = this.doc;
    if (!doc) return;
    const at = toDoc(this.view, s);
    const reach = FILL_REACH / this.view.scale;
    const colour = this.paint().hex;
    if (!doc.canFill) await this.lineArt;
    const t0 = performance.now();
    const result = doc.fill(at, colour, reach);
    const ms = performance.now() - t0;
    if (!result) {
      this.lastFill = `missed at ${Math.round(at.x)},${Math.round(at.y)}`;
      this.diagnostics.log(`fill: ${this.lastFill}`);
      return;
    }
    this.lastFill = `${result.pixels.toLocaleString('en')} px in ${ms.toFixed(1)} ms`;
    this.diagnostics.log(`fill ${this.lastFill} · ${this.undoText()}`);
    this.dirty = true;
    this.used(colour);
    this.refreshHistory();
  }

  // Remembers a colour that went on the page, unless the tin has it.
  private used(hex: string): void {
    if (inTin(hex)) return;
    this.recents.update((r) => withRecent(r, hex));
    try {
      localStorage.setItem(RECENTS_KEY, JSON.stringify(this.recents()));
    } catch {
      // Private mode or blocked storage: recents just don't persist.
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (e.code === 'Space') {
      this.input.spaceHeld = e.type === 'keydown';
      if (e.target === document.body) e.preventDefault();
      return;
    }
    if (e.type === 'keydown' && e.key === 'Escape') this.sheetOpen.set(false);
    if (e.type !== 'keydown' || !(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      this.undo();
    } else if ((key === 'z' && e.shiftKey) || key === 'y') {
      e.preventDefault();
      this.redo();
    }
  }

  // ---- Toolbar -------------------------------------------------------------

  protected undo(): void {
    if (this.doc?.undo()) this.diagnostics.log(`undo · ${this.undoText()}`);
    this.refreshHistory();
  }

  protected redo(): void {
    if (this.doc?.redo()) this.diagnostics.log(`redo · ${this.undoText()}`);
    this.refreshHistory();
  }

  protected fit(): void {
    if (!this.doc) return;
    this.view = fitView(this.doc.size, this.stage, this.insets);
    this.viewDirty = true;
    this.fitted = true;
  }

  // Picking a colour keeps Fill, but switches the eraser back to Pencil.
  protected choosePaint(p: Paint): void {
    this.paint.set(p);
    if (this.tool() === 'eraser') this.tool.set('pencil');
  }

  protected toggleSheet(): void {
    this.sheetOpen.update((open) => !open);
  }

  // ---- Finished and leaving --------------------------------------------------

  protected openFinished(): void {
    const doc = this.doc;
    const picture = this.picture();
    if (!doc || !picture) return;
    this.apply(this.input.reset());
    this.finishedPng.set(null);
    this.finishedOpen.set(true);
    const t0 = performance.now();
    this.sheetOpen.set(false);
    flatten([this.fillRef().nativeElement, this.colourRef().nativeElement], picture.svg, doc.size, (ctx) => doc.drawInk(ctx))
      .then((png) => {
        this.diagnostics.log(`finished: PNG ${megabytes(png.size)} in ${Math.round(performance.now() - t0)} ms`);
        if (this.finishedOpen()) this.finishedPng.set(png);
      })
      .catch((err: unknown) => this.diagnostics.log(`finished: export failed: ${String(err)}`));
  }

  protected closeFinished(): void {
    this.finishedOpen.set(false);
    this.finishedPng.set(null);
  }

  protected leaveToLibrary(): void {
    this.leaving = true;
    void this.router.navigate(['/']);
  }

  // The route's canDeactivate guard: with colour on the page, ask first.
  canLeave(): boolean | Promise<boolean> {
    if (!this.dirty || this.leaving) return true;
    const dialog = this.leaveDialogRef().nativeElement;
    this.apply(this.input.reset());
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => (this.resolveLeave = resolve));
  }

  protected onLeaveDialogClosed(): void {
    const leave = this.leaveDialogRef().nativeElement.returnValue === 'leave';
    if (leave) this.leaving = true;
    this.resolveLeave?.(leave);
    this.resolveLeave = null;
  }

  // After every change to the page: undo and redo, and which numbers
  // have colour over them.
  private refreshHistory(): void {
    this.canUndo.set(this.doc?.canUndo ?? false);
    this.canRedo.set(this.doc?.canRedo ?? false);
    this.refreshCovered();
  }

  // ---- Paint by numbers ------------------------------------------------------

  protected toggleNumbers(): void {
    const on = !this.numbersOn();
    this.numbersOn.set(on);
    this.diagnostics.log(`paint by numbers ${on ? 'on' : 'off'}`);
    if (!on) return;
    this.refreshCovered();
    // The layer is drawn on the next render; size its numbers for the zoom then.
    afterNextRender(() => this.sizeNumbers(true), { injector: this.injector });
  }

  private refreshCovered(): void {
    const doc = this.doc;
    if (!doc || !this.numbersOn()) return;
    const t0 = performance.now();
    this.covered.set(coveredSpots(this.numberSpots().map((s) => ({ ...s, room: 0 })), (x, y) => doc.alphaAt(x, y)));
    this.lastNumbers = `${this.covered().reduce((n, c) => n + c, 0)} of ${this.numberSpots().length} coloured over · checked in ${(performance.now() - t0).toFixed(1)} ms`;
  }

  // Keeps the numbers one size on screen, and shows only those whose areas
  // have room for them at this zoom. Straight to the DOM: it runs every
  // frame of a pinch.
  private sizeNumbers(all = false): void {
    const svg = this.numbersRef()?.nativeElement;
    if (!svg) return;
    const scale = this.view.scale;
    svg.style.setProperty('--fs', String(NUMBER_PX / scale));
    const spots = this.numberSpots();
    if (this.numbersSmall.length !== spots.length) {
      this.numbersSmall = new Uint8Array(spots.length);
      all = true;
    }
    const groups = svg.children;
    for (let i = 0; i < spots.length && i < groups.length; i++) {
      const small = scale < spots[i].minScale ? 1 : 0;
      if (!all && small === this.numbersSmall[i]) continue;
      this.numbersSmall[i] = small;
      groups[i].classList.toggle('small', small === 1);
    }
  }

  // ---- View ----------------------------------------------------------------

  private setView(view: View): void {
    this.view = view;
    this.viewDirty = true;
    this.fitted = false;
  }

  private measureStage(): void {
    const rect = this.stageRef().nativeElement.getBoundingClientRect();
    if (rect.width === 0) return;
    this.stage = { width: rect.width, height: rect.height };
    this.stageLeft = rect.left;
    this.stageTop = rect.top;
    this.measureInsets(rect);
    if (!this.doc) return;
    // Rotating or resizing only refits the view; the document is untouched.
    if (this.fitted) this.fit();
    else this.setView(clampPan(this.view, this.doc.size, this.stage));
  }

  // How much of each stage edge the controls cover. The tool roll runs
  // down the left in landscape and across the top in portrait.
  private measureInsets(stage: DOMRect): void {
    const bar = this.topBarRef().nativeElement.getBoundingClientRect();
    const roll = this.toolRollRef().nativeElement.getBoundingClientRect();
    const tin = this.paintTinRef().nativeElement.getBoundingClientRect();
    const rollAcross = roll.width > roll.height;
    const top = (rollAcross ? roll.bottom : bar.bottom) - stage.top + FIT_GAP;
    const left = rollAcross ? FIT_GAP : roll.right - stage.left + FIT_GAP;
    this.insets = {
      top,
      left,
      // Keep the page centred on the screen when the roll is at the side.
      right: rollAcross ? FIT_GAP : left,
      bottom: stage.bottom - tin.top + FIT_GAP,
    };
  }

  private measureStageOrigin(): void {
    const rect = this.stageRef().nativeElement.getBoundingClientRect();
    this.stageLeft = rect.left;
    this.stageTop = rect.top;
  }

  private applyView(): void {
    const { scale, tx, ty } = this.view;
    this.pageRef().nativeElement.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    this.viewDirty = false;
    if (this.numbersOn()) this.sizeNumbers();
    if (this.doc) this.zoomPercent.set(Math.round((scale / fitView(this.doc.size, this.stage, this.insets).scale) * 100));
  }

  // ---- Diagnostics ---------------------------------------------------------

  // The gear in the bottom-left corner. Always shown for now; it will
  // move behind a build setting.
  protected toggleDebug(): void {
    this.showDebug.update((on) => !on);
    if (this.showDebug()) this.updateReadout();
  }

  private undoText(): string {
    return `${this.doc?.undoDepth ?? 0} steps · ${megabytes(this.doc?.undoBytes ?? 0)}`;
  }

  private readoutLines(): ReadoutLine[] {
    const d = this.diagnostics;
    const s = d.lastStroke;
    const frames = d.frameStats();
    const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return [
      { label: 'pen mode', value: this.input.penMode ? 'on' : 'off' },
      { label: 'stroke', value: s ? `${s.tool} by ${s.kind} · ${s.hz ?? '-'} Hz · ${s.samples} samples` : '-' },
      { label: 'pressure', value: s ? `${s.pressureMin.toFixed(2)}–${s.pressureMax.toFixed(2)} (avg ${s.pressureAvg.toFixed(2)})` : '-' },
      { label: 'fill', value: this.lastFill },
      { label: 'numbers', value: this.numberSheet() ? (this.numbersOn() ? this.lastNumbers : 'off') : 'none for this picture' },
      { label: 'draw', value: s?.drawMsPerEvent != null ? `${s.drawMsPerEvent.toFixed(2)} ms/event` : '-' },
      { label: 'commit', value: `${d.lastCommitMs.toFixed(1)} ms` },
      { label: 'frame', value: `${frames.avg.toFixed(1)} ms avg · ${frames.max.toFixed(0)} ms max` },
      { label: 'zoom', value: `${this.zoomPercent()}% of fit` },
      { label: 'undo', value: this.undoText() },
      { label: 'JS heap', value: memory ? megabytes(memory.usedJSHeapSize) : 'n/a' },
    ];
  }

  private updateReadout(): void {
    this.readout.set(this.readoutLines());
  }

  private snapshot(): void {
    const lines = this.readoutLines();
    const get = (label: string) => lines.find((l) => l.label === label)?.value ?? '-';
    this.diagnostics.snapshot(`frame ${get('frame')} · heap ${get('JS heap')} · undo ${get('undo')} · ${get('zoom')}`);
  }

  protected async copyReport(): Promise<void> {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const installed = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
    const size = this.docSize();
    const t = this.tuning();
    const device = await deviceLabel();
    const text = this.diagnostics.report(`Colouring report · ${device}`, [
      [
        'Device',
        [
          `device: ${device}`,
          `user agent: ${navigator.userAgent}`,
          `screen ${screen.width}×${screen.height} · viewport ${innerWidth}×${innerHeight} · DPR ${devicePixelRatio}`,
          `cores ${navigator.hardwareConcurrency ?? '?'} · device memory ${nav.deviceMemory ?? '?'} GB · touch points ${navigator.maxTouchPoints}`,
          `installed app: ${installed ? 'yes' : 'no'} · secure context: ${isSecureContext}`,
        ],
      ],
      ['App updates', this.updates.events.length ? [...this.updates.events] : ['nothing to report']],
      [
        'Settings',
        [
          `picture ${this.picture()?.id ?? '-'} · document ${size ? `${size.width}×${size.height}` : '-'}`,
          `tool ${this.tool()} · size ${this.sizeIndex() + 1} · colour ${this.paint().name} ${this.paint().hex}`,
          `fingers draw in pen mode ${this.fingersDraw()} · smoothing ${this.smoothing()}`,
          `pencil: width at no pressure ${t.sizeMin} · opacity ${t.opacityMin}–${t.opacityMax} · curve ${t.gamma}`,
          `paint: opacity ${this.paintTuning().strokeAlpha} · softness ${this.paintTuning().softness} · width at no pressure ${this.paintTuning().sizeMin}`,
          `line (screen px): smoothing ${this.inkTuning().smoothing} · detail ${this.inkTuning().tolerance} · closes within ${this.inkTuning().closeGap} · joins within ${this.inkTuning().snapGap}`,
        ],
      ],
      ['Readout now', this.readoutLines().map((l) => `${l.label}: ${l.value}`)],
    ]);
    const ok = await copyText(text);
    this.copyStatus.set(ok ? `copied ${text.split('\n').length} lines ✓` : 'copy failed');
    setTimeout(() => this.copyStatus.set('tap to copy report'), 2500);
  }

  protected clearLog(): void {
    this.diagnostics.clear();
  }

  protected setFingersDraw(value: boolean): void {
    this.fingersDraw.set(value);
    this.input.fingersDrawInPenMode = value;
  }
}

interface UADataValues {
  model?: string;
  platform?: string;
  platformVersion?: string;
  fullVersionList?: { brand: string; version: string }[];
}

// A short name for the device, so reports can be told apart: e.g.
// "Pixel 8 · Android 15 · Chrome 157 · phone". Chrome's user agent string
// hides the model ("Android 10; K"), so ask User-Agent Client Hints for it.
async function deviceLabel(): Promise<string> {
  const short = Math.min(screen.width, screen.height);
  const kind = navigator.maxTouchPoints === 0 ? 'desktop' : short < 600 ? 'phone' : 'tablet';
  const uaData = (navigator as Navigator & {
    userAgentData?: { getHighEntropyValues(hints: string[]): Promise<UADataValues> };
  }).userAgentData;
  try {
    const v = await uaData!.getHighEntropyValues(['model', 'platform', 'platformVersion', 'fullVersionList']);
    const chrome = v.fullVersionList?.find((b) => b.brand === 'Google Chrome' || b.brand === 'Chromium');
    const platform = v.platform ? `${v.platform} ${v.platformVersion?.split('.')[0] ?? ''}`.trim() : '';
    const browser = chrome ? `Chrome ${chrome.version.split('.')[0]}` : '';
    return [v.model || 'unknown model', platform, browser, kind].filter(Boolean).join(' · ');
  } catch {
    // Safari and Firefox have no client hints: fall back to the string.
    const ua = navigator.userAgent;
    const os = /iPad|iPhone|Android [\d.]+|Mac OS X|Windows|Linux/.exec(ua)?.[0] ?? 'unknown OS';
    const m = /(Version|Firefox|Chrome)\/(\d+)/.exec(ua);
    const browser = m ? `${m[1] === 'Version' ? 'Safari' : m[1]} ${m[2]}` : '';
    return [os, browser, kind].filter(Boolean).join(' · ');
  }
}

function loadRecents(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((c): c is string => typeof c === 'string' && /^#[0-9A-F]{6}$/i.test(c)).slice(0, 8) : [];
  } catch {
    return [];
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for when the async clipboard is unavailable.
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}
