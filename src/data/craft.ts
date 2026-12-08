export type CraftItem = {
  title: string;
  date: string;
  href?: string;
  src: string;
  /** First frame of the clip, painted while the video itself loads. */
  poster?: string;
  aspect: number;
};

// Clips are encoded at 1344px wide: 2x the widest a card ever gets (the 672px
// content column). Posters are frame 0 of each clip, so the swap to the playing
// video is seamless. The HDR clips (Physical Input, HDR Sunset) keep their
// original encode and have no poster — an SDR still would visibly shift when the
// HLG video takes over.
export const CRAFT_ITEMS: CraftItem[] = [
  {
    title: "Segmented Scrolling",
    date: "December 7, 2026",
    src: "/design/segmented-scrolling.mp4",
    poster: "/design/posters/segmented-scrolling.webp",
    aspect: 1920 / 1080,
  },
  {
    title: "Physical Input",
    date: "October 28, 2026",
    href: "https://x.com/notcnrad/status/2115654565584375919",
    src: "/design/physical-input.mp4",
    aspect: 1720 / 916,
  },
  {
    title: "A-(eye) candy",
    date: "October 6, 2026",
    href: "https://x.com/notcnrad/status/2107466404031328554",
    src: "/design/a-eye-candy.mp4",
    poster: "/design/posters/a-eye-candy.webp",
    aspect: 1920 / 1080,
  },
  {
    title: "HDR Sunset",
    date: "July 2, 2026",
    href: "https://x.com/notcnrad/status/2072581377141211312?s=20",
    src: "/design/hdr-sunset.mp4",
    aspect: 1920 / 1080,
  },
  {
    title: "Bionic Scrolling",
    date: "June 10, 2026",
    href: "https://x.com/notcnrad/status/2064720742139228200",
    src: "/design/bionic-scrolling.mp4",
    poster: "/design/posters/bionic-scrolling.webp",
    aspect: 2984 / 1586,
  },
  {
    title: "Slide to Agree",
    date: "October 16, 2025",
    href: "https://x.com/notcnrad/status/1978680621980438889",
    src: "/design/slide-to-agree.mp4",
    poster: "/design/posters/slide-to-agree.webp",
    aspect: 2408 / 1354,
  },
  {
    title: "Digital Signatures",
    date: "August 16, 2025",
    href: "https://x.com/notcnrad/status/1956805856374251759",
    src: "/design/digital-signatures.mp4",
    poster: "/design/posters/digital-signatures.webp",
    aspect: 3014 / 1548,
  },
  {
    title: "Dismissable Toasts",
    date: "July 8, 2025",
    href: "https://x.com/notcnrad/status/1942453977313878270",
    src: "/design/dismissable-toasts.mp4",
    poster: "/design/posters/dismissable-toasts.webp",
    aspect: 2882 / 1562,
  },
  {
    title: "Documenting Life",
    date: "July 5, 2025",
    href: "https://x.com/notcnrad/status/1941561256164598196",
    src: "/design/documenting-life.mp4",
    poster: "/design/posters/documenting-life.webp",
    aspect: 3006 / 1588,
  },
  {
    title: "Marking Menus",
    date: "June 1, 2025",
    href: "https://x.com/notcnrad/status/1929283404563984785",
    src: "/design/marking-menus.mp4",
    poster: "/design/posters/marking-menus.webp",
    aspect: 1528 / 856,
  },
];
