import { CRAFT_ITEMS, type CraftItem } from "../data/craft";

/** Run `fn` once the main thread is idle (Safari has no requestIdleCallback). */
export function whenIdle(fn: () => void) {
  if ("requestIdleCallback" in window) requestIdleCallback(fn);
  else setTimeout(fn, 1000);
}

const imageCache = new Set<string>();

export function preloadImage(src: string) {
  if (imageCache.has(src)) return;
  imageCache.add(src);
  const img = new Image();
  img.src = src;
}

// Route chunks, warmed on nav hover/focus so the click never waits on a fetch.
// These are the same specifiers the router's lazy() calls use, so the module is
// simply already in the cache by the time the route renders.
const ROUTE_CHUNKS: Record<string, () => Promise<unknown>> = {
  work: () => import("../routes/home"),
  craft: () => import("../routes/craft"),
  art: () => import("../routes/art"),
  more: () => import("../routes/more"),
};

export function preloadRoute(name: string) {
  ROUTE_CHUNKS[name]?.().catch(() => {});
}

/** The reading view + every component a post can embed — one chunk. */
export function preloadWriting() {
  import("../components/WritingOverlay").catch(() => {});
}

// Craft videos. One <video> element per clip, created once and reused across
// visits to /craft, so returning to the page never re-buffers.
export const craftVideoElements = new Map<string, HTMLVideoElement>();

// How many clips sit in the first screenful of /craft. Only these are buffered
// ahead of time; the rest show their poster and load as they scroll into view.
const EAGER_VIDEOS = 3;

export function getCraftVideo(item: CraftItem, eager: boolean) {
  let video = craftVideoElements.get(item.src);
  if (!video) {
    video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.loop = true;
    if (item.poster) video.poster = item.poster;
    // Without a poster there is nothing to paint until the clip has data, so
    // always buffer it.
    video.preload = eager || !item.poster ? "auto" : "none";
    video.src = item.src;
    craftVideoElements.set(item.src, video);
  }
  return video;
}

let craftPreloaded = false;

/**
 * Called on hover/focus of the craft nav link — a strong signal the page is
 * about to open. Fetches every poster (a few KB each) and starts buffering the
 * clips in the first screenful. Deliberately not run on page load: most visits
 * never open /craft, and this used to cost them megabytes.
 */
export function preloadCraftVideos() {
  if (craftPreloaded) return;
  craftPreloaded = true;
  CRAFT_ITEMS.forEach((item, i) => {
    if (item.poster) preloadImage(item.poster);
    if (i < EAGER_VIDEOS) getCraftVideo(item, true);
  });
}

export function preloadArtImages() {
  // Dynamically import art data to avoid pulling it into the main bundle
  Promise.all([import("../data/art"), import("../components/art/BlurImage")]).then(
    ([{ WORKS }, { previewUrl }]) => {
      const PRELOAD_AHEAD = 3;
      for (let off = -PRELOAD_AHEAD; off <= PRELOAD_AHEAD; off++) {
        const idx = ((off % WORKS.length) + WORKS.length) % WORKS.length;
        const piece = WORKS[idx]!;
        preloadImage(previewUrl(piece.href));
      }
    },
  );
}
