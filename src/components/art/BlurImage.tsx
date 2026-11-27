import { memo, useEffect, useRef, useState } from "react";

export function previewUrl(href: string) {
  return href.replace("/art/carousel/", "/art/preview/");
}

export function largeUrl(href: string, format: "avif" | "webp" = "avif") {
  return href
    .replace("/art/carousel/", "/art/large/")
    .replace(/\.webp$/, `.${format}`);
}

function loadDecoded(src: string) {
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // Decode off the main paint path. decode() can reject (e.g. when
      // interrupted) even though the image is fine — show it anyway.
      img
        .decode()
        .catch(() => {})
        .finally(() => resolve(src));
    };
    img.onerror = () => reject(new Error(`failed to load ${src}`));
    img.src = src;
  });
}

const largeLoads = new Map<string, Promise<string>>();

/**
 * Loads and decodes a piece's full-size image, resolving to the URL that
 * worked: the AVIF (a tenth of the size), or the near-lossless webp in browsers
 * that can't decode AVIF. Deduped per piece, so a prefetch and the lightbox
 * share one request.
 */
export function loadLarge(href: string) {
  let load = largeLoads.get(href);
  if (!load) {
    load = loadDecoded(largeUrl(href, "avif")).catch(() =>
      loadDecoded(largeUrl(href, "webp")),
    );
    // Don't cache a failure (e.g. offline) — let the next open retry.
    load.catch(() => largeLoads.delete(href));
    largeLoads.set(href, load);
  }
  return load;
}

/** Warm a piece's full-size image ahead of the lightbox needing it. */
export function prefetchLarge(href: string) {
  loadLarge(href).catch(() => {});
}

const loadedSrcs = new Set<string>();

export const BlurImage = memo(function BlurImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const cachedAlready = loadedSrcs.has(src);
  const [loaded, setLoaded] = useState(cachedAlready);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) {
      loadedSrcs.add(src);
      setLoaded(true);
    }
  }, [src]);

  return (
    <div className="relative h-full w-full">
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        draggable={false}
        onLoad={() => {
          loadedSrcs.add(src);
          setLoaded(true);
        }}
        className={`${className} absolute inset-0 ${cachedAlready ? "opacity-100" : `transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`}`}
      />
    </div>
  );
});
