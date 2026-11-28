import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useSpring,
  useTransform,
  type MotionValue,
} from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ArtPiece } from "../../data/art";
import { loadLarge, previewUrl } from "./BlurImage";
import {
  CARD_CORNER,
  drawLabel,
  FOCUSED_HEIGHT,
  FOCUSED_WIDTH,
} from "./cardLabel";

// The focused view: a piece lifted out of the carousel and held up to look at.
//
// Lifting is one continuous move. The piece starts as exactly what the
// carousel's front card shows — the same crop, the same rounded corners, in
// the same place — and from there its window opens while the image behind it
// grows, until the whole piece is showing. Nothing is swapped for a bigger
// picture. Putting it back is that move run backwards.
//
// One spring value, `lift` (0 = in the carousel, 1 = held up), drives all of
// it: the piece's transform and clip, the backdrop, the controls. Only
// transforms, a clip-path and opacities change — no layout — and because it is
// a spring, closing part-way through opening simply turns around, keeping its
// speed, rather than starting over.
//
// Held up, the piece leans a little towards the pointer, like a print in your
// hands, and moving to the next piece is turning to it: the old one swings
// away to one side as the new one swings in from the other.

const LIFT = { type: "spring", stiffness: 210, damping: 26, mass: 1 } as const;
// Putting it back is a little quicker than picking it up.
const LOWER = { type: "spring", stiffness: 320, damping: 34, mass: 1 } as const;
const TURN = { type: "spring", stiffness: 240, damping: 28, mass: 1 } as const;
// How the lean follows the pointer: soft, with a little float.
const LEAN = { stiffness: 140, damping: 18, mass: 1 };
// The most the piece leans, in degrees, with the pointer at the screen's edge.
const MAX_LEAN = 5;
const PERSPECTIVE = 1400;
// Corner radius of the piece once held up.
const HELD_CORNER = 12;

type Size = { width: number; height: number };
type Rect = { left: number; top: number; width: number; height: number };

function computeTargetRect(piece: ArtPiece, viewport: Size): Rect {
  const aspect = piece.width / piece.height;
  const maxW = viewport.width * 0.8;
  const maxH = viewport.height * 0.8;

  let width = Math.min(piece.width, maxW);
  let height = width / aspect;
  if (height > maxH) {
    height = maxH;
    width = height * aspect;
  }
  return {
    width,
    height,
    left: (viewport.width - width) / 2,
    top: (viewport.height - height) / 2,
  };
}

/**
 * The preview, and over it the full-size image once it is ready. `sharpen`
 * holds the full-size load back until the view has settled on this piece — so
 * its decode never competes with a transition for frames, and pieces merely
 * passed through never load it at all.
 */
function PieceImage({ piece, sharpen }: { piece: ArtPiece; sharpen: boolean }) {
  const [full, setFull] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!sharpen) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      loadLarge(piece.href).then(
        (src) => {
          if (!cancelled) setFull(src);
        },
        () => {},
      );
    }, 140);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sharpen, piece.href]);

  return (
    <>
      <img
        src={previewUrl(piece.href)}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="absolute inset-0 h-full w-full object-cover"
      />
      {full ? (
        <img
          src={full}
          alt={piece.name}
          draggable={false}
          onLoad={() => setVisible(true)}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ease-out"
          style={{ opacity: visible ? 1 : 0 }}
        />
      ) : null}
    </>
  );
}

/**
 * The piece's own colours as a soft field, for the glow behind it. A
 * miniature of the image — a few dozen pixels — stretched large: the
 * browser's own smoothing turns it into a blur for free, with no filter to
 * re-run on every frame the piece moves.
 */
function Aura({ piece }: { piece: ArtPiece }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let dead = false;
    const image = new Image();
    image.onload = () => {
      const canvas = ref.current;
      const ctx = canvas?.getContext("2d");
      if (dead || !canvas || !ctx) return;
      // Down in two steps, so every source pixel contributes.
      const step = document.createElement("canvas");
      step.width = canvas.width * 6;
      step.height = canvas.height * 6;
      const stepCtx = step.getContext("2d");
      if (!stepCtx) return;
      stepCtx.imageSmoothingQuality = "high";
      stepCtx.drawImage(image, 0, 0, step.width, step.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(step, 0, 0, canvas.width, canvas.height);
      canvas.dataset.ready = "";
    };
    image.src = previewUrl(piece.href);
    return () => {
      dead = true;
    };
  }, [piece.href]);

  return (
    <canvas
      ref={ref}
      width={12}
      height={Math.max(4, Math.round((12 * piece.height) / piece.width))}
      aria-hidden="true"
      className="absolute -inset-[22%] h-[144%] w-[144%] opacity-0 transition-opacity duration-500 ease-out data-ready:opacity-100"
      style={{
        // Fades out to nothing well before its own edge.
        maskImage:
          "radial-gradient(closest-side, black 30%, rgba(0,0,0,0.55) 58%, rgba(0,0,0,0.18) 80%, transparent 100%)",
        WebkitMaskImage:
          "radial-gradient(closest-side, black 30%, rgba(0,0,0,0.55) 58%, rgba(0,0,0,0.18) 80%, transparent 100%)",
      }}
    />
  );
}

// Moving to another piece: the one leaving swings away to one side, the one
// arriving swings in from the other. `direction` is +1 for next, -1 for
// previous.
const turn = {
  enter: (direction: number) => ({
    x: direction * 72,
    rotateY: direction * -14,
    scale: 0.94,
    opacity: 0,
  }),
  center: {
    x: 0,
    rotateY: 0,
    scale: 1,
    opacity: 1,
    transition: { ...TURN, opacity: { duration: 0.22, ease: "easeOut" } },
  },
  exit: (direction: number) => ({
    x: direction * -72,
    rotateY: direction * 14,
    scale: 0.94,
    opacity: 0,
    transition: { ...TURN, opacity: { duration: 0.16, ease: "easeOut" } },
  }),
} as const;

function Piece({
  piece,
  target,
  lift,
  source,
  leanX,
  leanY,
  sharpen,
  still,
}: {
  piece: ArtPiece;
  target: Rect;
  lift: MotionValue<number>;
  /** The carousel's front card: where the piece comes from and goes back to. */
  source: React.RefObject<Rect>;
  /** Pointer position across and down the screen, -1..1, sprung. */
  leanX: MotionValue<number>;
  leanY: MotionValue<number>;
  sharpen: boolean;
  /** Reduced motion: no lean. */
  still: boolean;
}) {
  // The piece is laid out once, at its held-up size, and never resized. At
  // lift 0 it is scaled down until it covers the card exactly as the card's
  // own image does, and clipped to the card; from there the scale and the
  // clip open up together.
  const targetRef = useRef(target);
  targetRef.current = target;
  const pose = (v: number) => {
    const s = source.current;
    const t = targetRef.current;
    const s0 = Math.max(s.width / t.width, s.height / t.height);
    const scale = s0 + (1 - s0) * v;
    const fromX = s.left + s.width / 2;
    const fromY = s.top + s.height / 2;
    const cx = fromX + (t.left + t.width / 2 - fromX) * v;
    const cy = fromY + (t.top + t.height / 2 - fromY) * v;
    // The window onto the piece, in screen pixels.
    const w = s.width + (t.width - s.width) * v;
    const h = s.height + (t.height - s.height) * v;
    return {
      // Relative to the piece's own (held-up) position, so at rest these are
      // exactly zero.
      x: cx - (t.width * scale) / 2 - t.left,
      y: cy - (t.height * scale) / 2 - t.top,
      scale,
      // clip-path is in the element's own (unscaled) pixels.
      insetX: Math.max(0, (t.width * scale - w) / 2 / scale),
      insetY: Math.max(0, (t.height * scale - h) / 2 / scale),
      radius: (CARD_CORNER + (HELD_CORNER - CARD_CORNER) * Math.min(v, 1)) / scale,
    };
  };

  const x = useTransform(lift, (v) => pose(v).x);
  const y = useTransform(lift, (v) => pose(v).y);
  const scale = useTransform(lift, (v) => pose(v).scale);
  const clipPath = useTransform(lift, (v) => {
    const { insetX, insetY, radius } = pose(v);
    return `inset(${insetY}px ${insetX}px round ${radius}px)`;
  });

  // The lean. Nothing while the piece is still in the carousel (it has to
  // leave and land square), all of it once held up. On the way up it also
  // tips back and returns — the motion of something being picked up.
  const rotateY = useTransform(() =>
    still ? 0 : leanX.get() * MAX_LEAN * lift.get(),
  );
  const rotateX = useTransform(() => {
    if (still) return 0;
    const v = Math.min(Math.max(lift.get(), 0), 1);
    return -leanY.get() * MAX_LEAN * v + Math.sin(v * Math.PI) * 5;
  });

  // Light catching the surface: a soft highlight that slides across, against
  // the lean.
  const sheenX = useTransform(leanX, (v) => `${-v * 22}%`);
  const sheenY = useTransform(leanY, (v) => `${-v * 22}%`);
  const sheenOpacity = useTransform(lift, [0.6, 1], [0, 1]);
  // The hairline round the piece's edge belongs to the held-up piece: it comes
  // in as the window finishes opening onto the whole image.
  const edgeOpacity = useTransform(lift, [0.85, 1], [0, 1]);
  // The glow behind: comes up as the piece does, and hangs back a little as
  // it leans, so the piece reads as in front of it.
  const auraOpacity = useTransform(lift, [0.35, 1], [0, 0.38]);
  const auraX = useTransform(leanX, (v) => -v * 14);
  const auraY = useTransform(leanY, (v) => -v * 14);

  return (
    <motion.div
      className="absolute"
      style={{
        left: target.left,
        top: target.top,
        width: target.width,
        height: target.height,
        rotateX,
        rotateY,
      }}
    >
      <motion.div
        className="absolute inset-0"
        style={{ opacity: auraOpacity, x: auraX, y: auraY }}
      >
        <Aura piece={piece} />
      </motion.div>

      <motion.div
        // The piece itself takes clicks (and does nothing with them): only
        // the space around it closes the view.
        className="pointer-events-auto absolute inset-0 overflow-hidden bg-neutral-900 will-change-transform"
        style={{ x, y, scale, originX: 0, originY: 0, clipPath }}
      >
        <PieceImage piece={piece} sharpen={sharpen} />
        {/* A faint light line just inside the edge, over the image: it
            defines the piece against the dark, most of all where the image
            itself is dark there. */}
        <motion.div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 inset-ring inset-ring-white/5"
          style={{ borderRadius: HELD_CORNER, opacity: edgeOpacity }}
        />
        {still ? null : (
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1/4"
            style={{
              x: sheenX,
              y: sheenY,
              opacity: sheenOpacity,
              background:
                "radial-gradient(closest-side, rgba(255,255,255,0.055), rgba(255,255,255,0.02) 45%, transparent 75%)",
            }}
          />
        )}
      </motion.div>
    </motion.div>
  );
}

export function LevitatedCard({
  piece,
  cardRect,
  getSourceRect,
  onClose,
  onNext,
  onPrev,
}: {
  piece: ArtPiece;
  cardRect: DOMRect;
  getSourceRect: () => DOMRect | null;
  onClose: () => void;
  onNext: () => void;
  onPrev: () => void;
}) {
  const reduceMotion = Boolean(useReducedMotion());
  const labelRef = useRef<HTMLCanvasElement>(null);

  const [viewport, setViewport] = useState<Size>(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    let frame = 0;
    const onResize = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setViewport({ width: window.innerWidth, height: window.innerHeight });
      });
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const target = useMemo(
    () => computeTargetRect(piece, viewport),
    [piece, viewport],
  );

  const lift = useMotionValue(0);
  const source = useRef<Rect>({
    left: cardRect.left,
    top: cardRect.top,
    width: cardRect.width,
    height: cardRect.height,
  });
  /** The lift has finished: full-size images may load. */
  const [held, setHeld] = useState(false);
  const closing = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // The card's caption over the piece. Lifting, it fades as the piece leaves
  // the card; putting back, `close` brings it in after the piece has landed.
  const labelOpacity = useMotionValue(1);
  useMotionValueEvent(lift, "change", (v) => {
    if (closing.current) return;
    labelOpacity.set(Math.min(Math.max(1 - v / 0.16, 0), 1));
  });
  /** +1 going to the next piece, -1 to the previous. */
  const [direction, setDirection] = useState(1);

  useEffect(() => {
    const controls = animate(
      lift,
      1,
      reduceMotion ? { duration: 0.2, ease: "easeOut" } : LIFT,
    );
    controls.then(() => {
      // A stopped animation resolves too; only a finished lift counts.
      if (!closing.current && lift.get() > 0.99) setHeld(true);
    });
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    setHeld(false);
    // Back into the carousel's front card, wherever that is now. Part-way
    // through lifting, the card it came from is still the right one.
    if (lift.get() > 0.98) {
      const rect = getSourceRect();
      if (rect) {
        source.current = {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        };
      }
    }
    // The card's caption stays away for the whole trip back: over a piece
    // still larger than the card it would show the card's outline too early.
    // It comes in once the piece has landed, and only then does the view go.
    if (rootRef.current) rootRef.current.style.pointerEvents = "none";
    animate(labelOpacity, 0, { duration: 0.1, ease: "easeOut" });
    animate(
      lift,
      0,
      reduceMotion ? { duration: 0.16, ease: "easeIn" } : LOWER,
    )
      .then(() =>
        animate(labelOpacity, 1, { duration: 0.18, ease: "easeOut" }),
      )
      .then(onClose);
  };

  const next = () => {
    if (closing.current) return;
    setDirection(1);
    onNext();
  };
  const prev = () => {
    if (closing.current) return;
    setDirection(-1);
    onPrev();
  };

  // The lean follows the pointer, anywhere on screen.
  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const leanX = useSpring(pointerX, LEAN);
  const leanY = useSpring(pointerY, LEAN);
  useEffect(() => {
    if (reduceMotion) return;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pointerX.set((e.clientX / window.innerWidth) * 2 - 1);
      pointerY.set((e.clientY / window.innerHeight) * 2 - 1);
    };
    // Leaving the window lets the piece come back to rest.
    const onLeave = () => {
      pointerX.set(0);
      pointerY.set(0);
    };
    window.addEventListener("pointermove", onMove);
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduceMotion]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onNext, onPrev]);

  // The card's own caption, shown as the piece leaves the carousel and again
  // once it has landed back in it. It is the same drawing the carousel uses,
  // so there is no moment at which the caption jumps or changes.
  useLayoutEffect(() => {
    const canvas = labelRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const label = drawLabel(piece, dpr);
    const ctx = canvas.getContext("2d");
    if (!label || !ctx) return;
    canvas.width = label.width;
    canvas.height = label.height;
    ctx.drawImage(label, 0, 0);
  }, [piece]);

  const backdropOpacity = useTransform(lift, [0, 0.7], [0, 1]);
  const chromeOpacity = useTransform(lift, [0.55, 1], [0, 1]);

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={piece.name}
      className="fixed inset-0 z-50"
    >
      <motion.div
        className="absolute inset-0 bg-black/80 backdrop-blur-sm"
        style={{ opacity: backdropOpacity }}
        onClick={close}
      />

      {/* Previous / next: just the arrow, with a hit area far larger than it.
          On a phone the arrows sit along the bottom, under the thumbs, each in
          the middle of a button half the screen wide. With more room, each
          is a strip down the whole edge of the screen. */}
      <motion.button
        type="button"
        onClick={prev}
        aria-label="Previous"
        className="group absolute bottom-0 left-0 z-10 flex h-24 w-1/2 cursor-pointer items-center justify-center pb-[env(safe-area-inset-bottom)] text-white/40 outline-none transition-colors duration-150 ease-out hover:text-white/90 focus-visible:text-white/90 active:text-white sm:top-0 sm:h-auto sm:w-16 sm:p-0"
        style={{ opacity: chromeOpacity }}
      >
        <ChevronLeft className="size-6 transition-transform duration-150 ease-out group-hover:-translate-x-0.5 group-active:-translate-x-1 sm:size-5" />
      </motion.button>

      <motion.button
        type="button"
        onClick={next}
        aria-label="Next"
        className="group absolute bottom-0 right-0 z-10 flex h-24 w-1/2 cursor-pointer items-center justify-center pb-[env(safe-area-inset-bottom)] text-white/40 outline-none transition-colors duration-150 ease-out hover:text-white/90 focus-visible:text-white/90 active:text-white sm:top-0 sm:h-auto sm:w-16 sm:p-0"
        style={{ opacity: chromeOpacity }}
      >
        <ChevronRight className="size-6 transition-transform duration-150 ease-out group-hover:translate-x-0.5 group-active:translate-x-1 sm:size-5" />
      </motion.button>

      {/* The pieces. Clicks pass through to the backdrop, which closes. */}
      <div className="pointer-events-none absolute inset-0">
        <AnimatePresence initial={false} custom={direction}>
          <motion.div
            key={piece.slug}
            custom={direction}
            variants={reduceMotion ? undefined : turn}
            initial="enter"
            animate="center"
            exit="exit"
            className="absolute inset-0"
            // Each piece turns, and leans, in its own perspective.
            style={{ perspective: PERSPECTIVE, transformPerspective: PERSPECTIVE }}
          >
            <Piece
              piece={piece}
              target={target}
              lift={lift}
              source={source}
              leanX={leanX}
              leanY={leanY}
              sharpen={held}
              still={reduceMotion}
            />
          </motion.div>
        </AnimatePresence>
      </div>

      <motion.canvas
        ref={labelRef}
        aria-hidden="true"
        className="pointer-events-none absolute rounded-xl"
        style={{
          left: source.current.left,
          top: source.current.top,
          width: FOCUSED_WIDTH,
          height: FOCUSED_HEIGHT,
          opacity: labelOpacity,
        }}
      />

      <motion.div
        className="pointer-events-none absolute flex items-center justify-center gap-3 text-sm"
        style={{
          left: target.left,
          width: target.width,
          top: target.top + target.height + 16,
          opacity: chromeOpacity,
        }}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={piece.slug}
            className="flex items-center justify-center gap-3"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            <p className="font-medium text-neutral-200">{piece.name}</p>
            <p className="text-neutral-500">{piece.date}</p>
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </div>,
    document.body,
  );
}
