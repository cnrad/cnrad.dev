import { mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

// Full-res lossless originals live OUTSIDE public/ so they never get copied into
// dist/ and uploaded to Cloudflare Pages (several exceed the 25 MiB/file limit).
// The browser only ever fetches the derived tiers below.
//
// ART_SRC overrides the source folder — e.g. `ART_SRC=public/art/large` derives
// the other tiers from the near-lossless 2048px files when the originals aren't
// on this machine. Tier names passed as arguments limit the run to those tiers:
//   ART_SRC=public/art/large bun run art:previews preview large-avif
const SRC = process.env.ART_SRC ?? "art-src";
const ONLY = process.argv.slice(2);

type Tier = {
  name: string;
  dest: string;
  format: "webp" | "avif";
  quality: number;
  nearLossless?: boolean;
  /** Cap the width, keeping the aspect ratio. */
  maxWidth?: number;
  /** Smallest size that still covers this box (aspect ratio kept, no crop). */
  cover?: { width: number; height: number };
};

// Derived tiers generated from the full-res lossless (VP8L) carousel originals.
// - preview:    lossy webp shown in the carousel cards and behind the lightbox
//               while it opens. Sized to cover the focused card (350x263 CSS px)
//               at 2x and no larger: up to 25 cards are mounted at once, so
//               every extra pixel here is decoded 25 times over.
// - large-avif: shown full-screen in the lightbox. AVIF at 4:4:4 holds the
//               gradients without banding at a fraction of the webp's size;
//               q80 (not lower) so the film grain in dark areas survives.
// - large:      near-lossless webp fallback for browsers without AVIF. Ordinary
//               lossy webp q80 visibly bands when shown that large.
const TIERS: Tier[] = [
  {
    name: "preview",
    dest: "public/art/preview",
    format: "webp",
    cover: { width: 700, height: 526 },
    quality: 85,
  },
  {
    name: "large-avif",
    dest: "public/art/large",
    format: "avif",
    maxWidth: 2048,
    quality: 80,
  },
  {
    name: "large",
    dest: "public/art/large",
    format: "webp",
    maxWidth: 2048,
    quality: 60,
    nearLossless: true,
  },
].filter((t) => ONLY.length === 0 || ONLY.includes(t.name)) as Tier[];

const files = (await readdir(SRC)).filter((f) => f.endsWith(".webp")).sort();

for (const tier of TIERS) {
  await mkdir(tier.dest, { recursive: true });

  let totalSrc = 0;
  let totalDest = 0;

  console.log(`\n${tier.name} (${tier.format}, q${tier.quality})`);

  for (const file of files) {
    const srcPath = join(SRC, file);
    const destPath = join(tier.dest, file.replace(/\.webp$/, `.${tier.format}`));
    // Never read and write the same file (ART_SRC pointed at a dest folder).
    if (srcPath === destPath) continue;

    const resized = sharp(srcPath).resize(
      tier.cover
        ? { ...tier.cover, fit: "outside", withoutEnlargement: true }
        : { width: tier.maxWidth, withoutEnlargement: true },
    );
    await (
      tier.format === "avif"
        ? resized.avif({
            quality: tier.quality,
            chromaSubsampling: "4:4:4",
            effort: 6,
          })
        : resized.webp({
            quality: tier.quality,
            nearLossless: tier.nearLossless ?? false,
            effort: 6,
          })
    ).toFile(destPath);

    const [srcStat, destStat] = await Promise.all([
      stat(srcPath),
      stat(destPath),
    ]);
    totalSrc += srcStat.size;
    totalDest += destStat.size;

    const srcMb = (srcStat.size / 1024 / 1024).toFixed(2);
    const destKb = (destStat.size / 1024).toFixed(0);
    const ratio = ((1 - destStat.size / srcStat.size) * 100).toFixed(1);
    console.log(
      `  ${file.padEnd(42)}  ${srcMb.padStart(7)} MB → ${destKb.padStart(5)} KB  (-${ratio}%)`,
    );
  }

  const totalSrcMb = (totalSrc / 1024 / 1024).toFixed(1);
  const totalDestMb = (totalDest / 1024 / 1024).toFixed(1);
  const totalRatio = ((1 - totalDest / totalSrc) * 100).toFixed(1);
  console.log(
    `  ${files.length} files: ${totalSrcMb} MB → ${totalDestMb} MB  (-${totalRatio}%)`,
  );
}
