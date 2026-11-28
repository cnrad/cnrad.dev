import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  animate,
  AnimatePresence,
  frame as motionFrame,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
} from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { WORKS } from "../../data/art";
import { prefetchLarge, previewUrl } from "./BlurImage";
import {
  CARD_CORNER,
  DATE_FONT,
  drawLabel,
  FOCUSED_HEIGHT,
  FOCUSED_WIDTH,
  NAME_FONT,
} from "./cardLabel";
import { CarouselRenderer, type Card } from "./carouselRenderer";
import { LevitatedCard } from "./LevitatedCard";

// The carousel: one card facing you, the rest fanned away on either side.
//
// Everything about it follows from a single number — `position`, how far along
// the row of works you are, in cards. It is continuous: 3.4 is four tenths of
// the way from the fourth card to the fifth, and every card's place, size,
// tilt and brightness is worked out from how far it is from that. So scrolling
// and dragging don't trigger steps; they move the number, and the carousel is
// wherever the number is, on the same frame. Let go, and a spring carries it
// to the nearest whole card.
//
// It is drawn in WebGL (see carouselRenderer.ts) — a card moving costs a few
// uniforms, not a layout — and only when the number changes.

// The original carousel, kept for browsers without WebGL.
const ArtCarouselClassic = lazy(() =>
  import("./ArtCarouselClassic").then((m) => ({ default: m.ArtCarouselClassic })),
);

const UNFOCUSED_WIDTH = 238;
const UNFOCUSED_HEIGHT = 179;
const ANGLED_WIDTH = UNFOCUSED_WIDTH / 3;
const ROTATION_Y = (70 * Math.PI) / 180;
const SIDE_GAP = 4;
const FOCUS_GAP = 16;
const PERSPECTIVE = 1200;
const HEIGHT = FOCUSED_HEIGHT + 60;
// The canvas runs on below the carousel's own box, for the glow under the
// front card to fall into. It takes up no room: the page lays out as before.
const GLOW_ROOM = 72;
const CORNER = CARD_CORNER;
const COUNT = WORKS.length;
const VISIBLE_SIDE = Math.min(Math.ceil(COUNT / 2), 12);

// How far a scroll or a drag has to travel to move on by one card.
const WHEEL_PER_CARD = 260;
const DRAG_PER_CARD = 240;
const DRAG_SLOP = 6;
// Settling onto a card: quick, no overshoot.
const SETTLE = { type: "spring", stiffness: 260, damping: 32, mass: 1 } as const;
// The same, after a scroll: firmer, so the card is caught rather than coasted to.
const SNAP = { type: "spring", stiffness: 380, damping: 39, mass: 1 } as const;

// Detents. While a scroll is driving the carousel directly, travel is shaped
// so that it is slow to leave a card and slow to arrive at the next, and quick
// in between — the cards hold on a little, like notches on a dial.
const DETENT = 1.7;
/** Scroll distance (in cards) → where the carousel is. */
function detent(raw: number) {
  const card = Math.round(raw);
  const d = raw - card;
  return card + Math.sign(d) * 0.5 * Math.pow(Math.abs(d) * 2, DETENT);
}
/** The inverse: where the carousel is → the scroll distance that puts it there. */
function undetent(at: number) {
  const card = Math.round(at);
  const d = at - card;
  return card + Math.sign(d) * 0.5 * Math.pow(Math.abs(d) * 2, 1 / DETENT);
}

const mod = (i: number) => ((i % COUNT) + COUNT) % COUNT;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

/** Everything about a card that depends on how far it is from the front. */
function place(offset: number) {
  const distance = Math.abs(offset);
  const side = Math.sign(offset);
  // 0 facing you, 1 (and beyond) fanned away.
  const away = Math.min(distance, 1);
  // Where the first card to either side sits; the rest follow at a fixed pitch.
  const first = FOCUSED_WIDTH / 2 + FOCUS_GAP + ANGLED_WIDTH / 2;
  return {
    x:
      side *
      (distance <= 1
        ? distance * first
        : first + (distance - 1) * (ANGLED_WIDTH + SIDE_GAP)),
    width: lerp(FOCUSED_WIDTH, UNFOCUSED_WIDTH, away),
    height: lerp(FOCUSED_HEIGHT, UNFOCUSED_HEIGHT, away),
    // Cards on the left turn to face right, and the other way about.
    tilt: -side * away * ROTATION_Y,
    brightness: lerp(1, 0.4, away),
    facing: 1 - away,
  };
}

function useIsMobile() {
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    setMobile(mq.matches);
    const handler = (e: MediaQueryListEvent) => setMobile(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return mobile;
}

const FADE =
  "linear-gradient(to right, transparent, transparent 10%, black 35%, black 65%, transparent 90%, transparent)";

export function ArtCarousel() {
  const reduceMotion = useReducedMotion();
  const isMobile = useIsMobile();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  /** The card at the front (a running count; it does not wrap). */
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [cardRect, setCardRect] = useState<DOMRect | null>(null);
  const [width, setWidth] = useState(0);
  const [unsupported, setUnsupported] = useState(false);

  const position = useMotionValue(0);

  // What the frame loop and the event handlers read. Kept out of React state:
  // none of it should cost a render.
  const live = useRef({
    renderer: null as CarouselRenderer | null,
    width: 0,
    mobile: false,
    expanded: false,
    /** The whole card the carousel is heading for. */
    target: 0,
    focused: 0,
    /** Per work: its image fading in. */
    loaded: new Float32Array(COUNT),
    fontsReady: false,
    /** 0..1: the front card has been lifted out, into the focused view. */
    lift: 0,
    /** The pointer is over the front card. */
    hot: 0,
    hotTarget: 0,
    scheduled: false,
    lastDraw: 0,
    drag: null as {
      id: number;
      startX: number;
      startY: number;
      origin: number;
      dragging: boolean;
    } | null,
    snap: 0 as ReturnType<typeof setTimeout> | 0,
    wheel: {
      /** Scroll distance so far, in cards, before the detent shaping. */
      raw: 0,
      /** The card the gesture started on. */
      from: 0,
      last: 0,
      lastSize: 0,
      peak: 0,
      /** The gesture's momentum tail is being ignored. */
      spent: false,
      /** Recent [time, raw] samples, for the speed at the moment of release. */
      trail: [] as [number, number][],
    },
  });
  const s = live.current;
  s.mobile = isMobile;
  s.expanded = expanded;

  // ── Drawing ────────────────────────────────────────────────────────────────

  /** The cards around the front, with everything the renderer needs. */
  const cardsAt = (at: number) => {
    const base = Math.round(at);
    const cards: (Card & { offset: number; slot: number })[] = [];
    for (let n = -VISIBLE_SIDE; n <= VISIBLE_SIDE; n++) {
      const slot = base + n;
      const offset = slot - at;
      const index = mod(slot);
      const p = place(offset);
      cards.push({
        index,
        slot,
        offset,
        x: s.width / 2 + p.x,
        y: HEIGHT / 2,
        width: p.width,
        height: p.height,
        tilt: p.tilt,
        brightness: p.brightness,
        caption: p.facing,
        glow: p.facing,
        absent: false,
        loaded: s.loaded[index]!,
      });
    }
    return cards;
  };

  function draw() {
    s.scheduled = false;
    const renderer = s.renderer;
    if (!renderer || s.width === 0) return;

    const now = performance.now();
    const dt = s.lastDraw ? Math.min(64, now - s.lastDraw) : 16;
    let busy = false;
    for (let i = 0; i < COUNT; i++) {
      const d = (renderer.hasImage(i) ? 1 : 0) - s.loaded[i]!;
      if (Math.abs(d) < 0.003) continue;
      s.loaded[i] = s.loaded[i]! + d * (1 - Math.exp(-dt / 180));
      busy = true;
    }
    const dl = (s.expanded ? 1 : 0) - s.lift;
    if (Math.abs(dl) > 0.003) {
      s.lift += dl * (1 - Math.exp(-dt / 110));
      busy = true;
    } else {
      s.lift = s.expanded ? 1 : 0;
    }
    const dh = s.hotTarget - s.hot;
    if (Math.abs(dh) > 0.003) {
      s.hot += dh * (1 - Math.exp(-dt / 60));
      busy = true;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cards = cardsAt(position.get());
    for (const card of cards) {
      // Captions are drawn the first time a card comes round to the front.
      if (card.caption > 0 && s.fontsReady && !renderer.hasLabel(card.index)) {
        const label = drawLabel(WORKS[card.index]!, dpr);
        if (label) renderer.setLabel(card.index, label);
      }
    }
    for (const card of cards) {
      if (Math.abs(card.offset) >= 0.5) continue;
      // The front card is out of the carousel while it is being looked at:
      // its place stands empty, and the light it cast fades.
      card.absent = s.expanded;
      card.glow *= 1 - s.lift;
    }
    // Furthest first, so nearer cards overlap them.
    cards.sort((a, b) => Math.abs(b.offset) - Math.abs(a.offset));

    renderer.draw({
      width: s.width,
      height: HEIGHT + GLOW_ROOM,
      dpr,
      cards,
      eyeX: s.width / 2,
      eyeY: HEIGHT / 2,
      perspective: PERSPECTIVE,
      corner: CORNER,
      hairline: 0.1 + 0.1 * s.hot,
      // Under the fade, the cards also go progressively out of focus: sharp
      // across the front card, deepening towards the sides. (The fade is
      // desktop-only, and so is this.)
      blur: s.mobile
        ? null
        : {
            center: s.width / 2,
            from: FOCUSED_WIDTH / 2 + 6,
            to: Math.min(s.width / 2, 600) * 0.8,
            sigma: 16,
          },
      // A card facing you lights the ground under it in its own colours;
      // the light belongs to the card, and fades as the card turns away.
      // Its reach stops short of whatever comes next on the page.
      glow: { reach: GLOW_ROOM - 8, strength: 0.42 },
    });

    s.lastDraw = busy ? now : 0;
    if (busy) schedule();
  }

  // Scheduled on Motion's own frame, so a spring's new value is on screen in
  // the frame it was computed.
  function schedule() {
    if (s.scheduled) return;
    s.scheduled = true;
    motionFrame.render(draw);
  }

  useMotionValueEvent(position, "change", (v) => {
    const front = Math.round(v);
    if (front !== s.focused) {
      s.focused = front;
      setFocusedIndex(front);
    }
    schedule();
  });

  // ── Setup ──────────────────────────────────────────────────────────────────

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const measure = () => {
      s.width = wrapper.clientWidth;
      setWidth(s.width);
      schedule();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unsupported]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new CarouselRenderer(canvas, schedule);
    if (!renderer.ok) {
      renderer.destroy();
      setUnsupported(true);
      return;
    }
    s.renderer = renderer;

    let dead = false;
    WORKS.forEach((piece, index) => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => {
        // Decode before uploading, so the upload never stalls a frame.
        image
          .decode()
          .catch(() => {})
          .then(() => {
            if (dead) return;
            renderer.setImage(index, image);
            schedule();
          });
      };
      image.src = previewUrl(piece.href);
    });
    // Canvas text falls back to another face if the font isn't in yet.
    Promise.all([document.fonts.load(NAME_FONT), document.fonts.load(DATE_FONT)])
      .catch(() => {})
      .then(() => {
        if (dead) return;
        s.fontsReady = true;
        schedule();
      });
    schedule();

    return () => {
      dead = true;
      s.renderer = null;
      s.loaded.fill(0);
      s.fontsReady = false;
      renderer.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobile, expanded]);

  // ── Moving ─────────────────────────────────────────────────────────────────

  const goTo = (slot: number) => {
    s.target = slot;
    // Behind the open lightbox there is nothing to watch, and the lightbox
    // should change piece the moment it is asked to.
    if (reduceMotion || s.expanded) position.jump(slot);
    // The spring starts from whatever speed the carousel already has, so a
    // flick, a scroll, or a second key press all flow into it.
    else animate(position, slot, SETTLE);
  };
  const goNext = () => goTo(s.target + 1);
  const goPrev = () => goTo(s.target - 1);

  /** Where the front card sits on screen. */
  const frontRect = () => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return null;
    const box = wrapper.getBoundingClientRect();
    return new DOMRect(
      box.left + box.width / 2 - FOCUSED_WIDTH / 2,
      box.top + (HEIGHT - FOCUSED_HEIGHT) / 2,
      FOCUSED_WIDTH,
      FOCUSED_HEIGHT,
    );
  };

  const open = () => {
    setCardRect(frontRect());
    setExpanded(true);
  };

  /** The card under a point, traced through the same projection the shader uses. */
  const cardAt = (clientX: number, clientY: number) => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return null;
    const box = wrapper.getBoundingClientRect();
    const px = clientX - box.left;
    const py = clientY - box.top;
    const eyeX = s.width / 2;
    const eyeY = HEIGHT / 2;
    const cards = cardsAt(position.get()).sort(
      (a, b) => Math.abs(a.offset) - Math.abs(b.offset),
    );
    for (const card of cards) {
      // A tilted card is a trapezoid with upright sides.
      const edge = (side: -1 | 1) => {
        const lx = (side * card.width) / 2;
        const w =
          (PERSPECTIVE + lx * Math.sin(card.tilt)) / PERSPECTIVE;
        return {
          x: eyeX + (card.x + lx * Math.cos(card.tilt) - eyeX) / w,
          half: card.height / 2 / w,
        };
      };
      const a = edge(-1);
      const b = edge(1);
      const left = a.x < b.x ? a : b;
      const right = a.x < b.x ? b : a;
      if (px < left.x || px > right.x) continue;
      const t = right.x > left.x ? (px - left.x) / (right.x - left.x) : 0;
      if (Math.abs(py - eyeY) <= lerp(left.half, right.half, t)) return card;
    }
    return null;
  };

  // A sideways scroll moves the carousel directly, a fraction of a card at a
  // time (through the detents above); a vertical scroll is the page's.
  //
  // The hard part is knowing when the scroll is over. A trackpad goes on
  // sending events for a second or so after the fingers lift — momentum, each
  // a little smaller than the last. Following those to the end is what leaves
  // a carousel drifting between two cards before it finally settles. So the
  // tail is recognised (the events have fallen to about half the gesture's
  // peak) and, at that moment, the carousel stops listening and snaps: to the
  // card its speed was carrying it to. The rest of the tail is ignored, until
  // the events grow again — which only a new push does.
  //
  // Needs a non-passive listener, to keep a sideways swipe from being
  // "history back".
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const w = s.wheel;

    const release = () => {
      if (s.snap) clearTimeout(s.snap);
      s.snap = 0;
      // Speed over the last moments of the scroll, in cards per second.
      const now = performance.now();
      const recent = w.trail.filter(([t]) => now - t < 90);
      const first = recent[0];
      const speed =
        first && now - first[0] > 8
          ? ((w.raw - first[1]) / (now - first[0])) * 1000
          : 0;
      // Where it was heading: carry on a little with that speed.
      let to = Math.round(w.raw + clamp(speed * 0.13, -2, 2));
      // A clear push off a card should never fall back onto it — but a
      // nudge should.
      const moved = w.raw - w.from;
      if (to === w.from && Math.abs(moved) > 0.3) to = w.from + Math.sign(moved);
      w.trail = [];
      s.target = to;
      animate(position, to, reduceMotion ? { duration: 0 } : SNAP);
    };

    const onWheel = (e: WheelEvent) => {
      if (s.expanded) return;
      const unit = e.deltaMode === 1 ? 16 : 1;
      const dx = e.deltaX * unit;
      if (Math.abs(dx) <= Math.abs(e.deltaY * unit)) return;
      e.preventDefault();

      const now = performance.now();
      const size = Math.abs(dx);
      const fresh = now - w.last > 140;
      w.last = now;

      if (w.spent && !fresh) {
        // In a momentum tail. Only a real new push — events growing again,
        // not shrinking — ends it.
        const pushed = size >= 5 && size > w.lastSize + 2;
        w.lastSize = size;
        if (!pushed) return;
      }
      if (fresh || w.spent) {
        // A new gesture: pick the carousel up from wherever it is.
        position.stop();
        w.spent = false;
        w.peak = 0;
        w.trail = [];
        w.raw = undetent(position.get());
        w.from = s.target;
      }
      w.lastSize = size;
      w.peak = Math.max(w.peak, size);

      // The tail: well down from the gesture's peak, and small in itself.
      if (w.peak >= 5 && size < Math.max(w.peak >= 12 ? 4 : 1.5, w.peak * 0.55)) {
        w.spent = true;
        release();
        return;
      }

      w.raw += dx / WHEEL_PER_CARD;
      w.trail.push([now, w.raw]);
      if (w.trail.length > 12) w.trail.shift();
      position.set(detent(w.raw));

      // A mouse wheel, or a slow drag of the fingers that simply stops, has
      // no tail to recognise: settle shortly after the last event instead.
      if (s.snap) clearTimeout(s.snap);
      s.snap = setTimeout(release, 70);
    };
    wrapper.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      wrapper.removeEventListener("wheel", onWheel);
      if (s.snap) clearTimeout(s.snap);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unsupported]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Take hold of it wherever it is, even mid-settle.
    position.stop();
    if (s.snap) clearTimeout(s.snap);
    s.drag = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origin: position.get(),
      dragging: false,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = s.drag;
    if (!d || d.id !== e.pointerId) {
      if (e.pointerType !== "mouse" || d) return;
      // Resting on the front card is intent: start on its full-size image.
      const card = cardAt(e.clientX, e.clientY);
      const hot = card && Math.abs(card.offset) < 0.5 ? 1 : 0;
      if (hot !== s.hotTarget) {
        s.hotTarget = hot;
        if (hot) prefetchLarge(WORKS[card!.index]!.href);
        schedule();
      }
      return;
    }
    const dx = e.clientX - d.startX;
    if (!d.dragging) {
      if (Math.hypot(dx, e.clientY - d.startY) < DRAG_SLOP) return;
      d.dragging = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.dataset.dragging = "";
    }
    // Dragging left brings the next card round.
    position.set(d.origin - dx / DRAG_PER_CARD);
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = s.drag;
    if (!d || d.id !== e.pointerId) return;
    s.drag = null;
    delete e.currentTarget.dataset.dragging;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (d.dragging) {
      // Let go: carry on a little with the speed it had, then settle.
      const carry = cancelled ? 0 : clamp(position.getVelocity() * 0.22, -3, 3);
      goTo(Math.round(position.get() + carry));
      return;
    }

    // A tap: the front card opens, any other comes to the front.
    const card = cancelled ? null : cardAt(e.clientX, e.clientY);
    if (card && Math.abs(card.offset) < 0.02) {
      open();
    } else {
      goTo(card ? card.slot : Math.round(position.get()));
    }
  };

  // Arrow keys (only when not expanded — LevitatedCard handles its own).
  useEffect(() => {
    if (expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") goPrev();
      else if (e.key === "ArrowRight") goNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  // While the lightbox is open, get the pieces either side ready for the
  // arrows — after the open/crossfade has had its frames.
  useEffect(() => {
    if (!expanded) return;
    const t = setTimeout(() => {
      prefetchLarge(WORKS[mod(focusedIndex - 1)]!.href);
      prefetchLarge(WORKS[mod(focusedIndex + 1)]!.href);
    }, 600);
    return () => clearTimeout(t);
  }, [expanded, focusedIndex]);

  // Close the expanded view when the tab is hidden — returning to it later
  // means re-decoding the large image, which leaves a blank card for seconds.
  useEffect(() => {
    if (!expanded) return;
    const onVisibilityChange = () => {
      if (document.hidden) setExpanded(false);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [expanded]);

  if (unsupported) {
    return (
      <Suspense fallback={<div style={{ height: HEIGHT }} />}>
        <ArtCarouselClassic />
      </Suspense>
    );
  }

  const focusedPiece = WORKS[mod(focusedIndex)]!;

  return (
    <>
      {/* Viewport-wide wrapper */}
      <div
        ref={wrapperRef}
        className="relative cursor-grab touch-pan-y select-none data-dragging:cursor-grabbing"
        style={{
          width: isMobile ? "100vw" : "min(100vw, 1200px)",
          marginLeft: isMobile
            ? "calc(-1.5rem - env(safe-area-inset-left))"
            : "calc(-1 * (min(100vw, 1200px) - 100%) / 2)",
          height: HEIGHT,
          WebkitUserSelect: "none",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e, false)}
        onPointerCancel={(e) => endDrag(e, true)}
        onPointerLeave={() => {
          if (s.hotTarget) {
            s.hotTarget = 0;
            schedule();
          }
        }}
      >
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          // Behind the page's content: the glow falls under whatever is below
          // the carousel, not over it.
          className="pointer-events-none absolute left-0 top-0 -z-1"
          style={{
            width: width || undefined,
            height: HEIGHT + GLOW_ROOM,
            // The sides fade out (desktop only; a phone shows edge to edge).
            maskImage: isMobile ? undefined : FADE,
            WebkitMaskImage: isMobile ? undefined : FADE,
          }}
        />

        {/* The canvas is a picture; this is the front card as far as the
            keyboard and assistive tech are concerned. Pointer taps are
            handled on the wrapper — this is the keyboard's Enter. */}
        <button
          type="button"
          aria-label={`Expand ${focusedPiece.name}`}
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-[inherit] rounded-xl outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70"
          style={{ width: FOCUSED_WIDTH, height: FOCUSED_HEIGHT }}
          onClick={(e) => {
            if (e.detail === 0) open();
          }}
        />
      </div>

      {/* Mobile navigation buttons */}
      {isMobile ? (
        <div className="flex items-center justify-between w-full mt-2">
          <button
            type="button"
            onClick={goPrev}
            className="hit-area-2 flex items-center justify-center size-8 rounded-full bg-neutral-800/60 text-neutral-400 active:bg-neutral-700/60 active:text-neutral-200 transition-colors"
            aria-label="Previous"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            onClick={goNext}
            className="hit-area-2 flex items-center justify-center size-8 rounded-full bg-neutral-800/60 text-neutral-400 active:bg-neutral-700/60 active:text-neutral-200 transition-colors"
            aria-label="Next"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      ) : null}

      {/* Levitated card — portaled to body so it escapes all stacking contexts */}
      <AnimatePresence>
        {expanded && cardRect ? (
          <LevitatedCard
            piece={focusedPiece}
            cardRect={cardRect}
            getSourceRect={frontRect}
            onClose={() => setExpanded(false)}
            onNext={goNext}
            onPrev={goPrev}
          />
        ) : null}
      </AnimatePresence>
    </>
  );
}
