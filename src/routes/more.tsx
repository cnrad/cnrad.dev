import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { motion } from "motion/react";
import { ExternalLink } from "lucide-react";
import { isLayoutIntroComplete } from "./layout";
import { WRITING } from "../lib/writing";
import { EASE } from "../lib/constants";
import { preloadWriting, whenIdle } from "../lib/preload";

const ITERATIONS = [
  { name: "v3.cnrad.dev", href: "https://v3.cnrad.dev", year: "2025" },
  { name: "v2.cnrad.dev", href: "https://v2.cnrad.dev", year: "2022" },
  { name: "v1.cnrad.dev", href: "https://v1.cnrad.dev", year: "2021" },
];

const BIRTH_YEAR = 2004;
const birthdayIn = (year: number) => new Date(year, 11, 8).getTime();

function getAge() {
  const now = Date.now();
  let year = new Date(now).getFullYear();
  if (now < birthdayIn(year)) year -= 1;

  const last = birthdayIn(year);
  const next = birthdayIn(year + 1);
  return year - BIRTH_YEAR + (now - last) / (next - last);
}

// Its own component so the 20-times-a-second tick re-renders this one text
// node, not the whole page around it.
function Age() {
  const [age, setAge] = useState(() => getAge());

  useEffect(() => {
    const interval = setInterval(() => setAge(getAge()), 50);
    return () => clearInterval(interval);
  }, []);

  return age.toFixed(10);
}

export function More() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const location = useLocation();
  const [shimmerEmail, setShimmerEmail] = useState(false);

  // A single gray highlight that slides (translateY) between writing rows and
  // fades (opacity) in/out. We keep the last position so leaving fades in place
  // instead of sliding back to the top.
  const [hlPos, setHlPos] = useState({ top: 0, height: 0 });
  const [hlVisible, setHlVisible] = useState(false);

  // The writing list is on this page, so fetch the reading view once things
  // settle — opening a post is then instant, including on touch (no hover).
  useEffect(() => {
    whenIdle(preloadWriting);
  }, []);

  useEffect(() => {
    if (location.hash !== "#email") return;
    // Wait for the layout intro on first load; on navigation, fire quickly.
    const delay = isLayoutIntroComplete() ? 600 : 2200;
    const t = setTimeout(() => setShimmerEmail(true), delay);
    return () => clearTimeout(t);
  }, [location.hash]);

  return (
    <div className="flex w-full flex-col gap-8 text-sm text-neutral-400 cursor-default mt-4">
      <p>
        i'm{" "}
        <span className="font-semibold text-neutral-200 tabular-nums">
          <Age />
        </span>{" "}
        years old. i was a swift student challenge winner in 2022. i am an avid
        enjoyer of electronic music, bouldering, and i'm alright at{" "}
        {/* The clip only plays while its popover is showing. It used to
            autoplay (and download in full) on every visit, hidden at opacity 0;
            now the poster holds the popover's shape until the first hover. */}
        <span
          className="group/drum relative inline-block"
          onMouseEnter={() => videoRef.current?.play().catch(() => {})}
          onMouseLeave={() => videoRef.current?.pause()}
          onFocus={() => videoRef.current?.play().catch(() => {})}
          onBlur={() => videoRef.current?.pause()}
        >
          <a
            className="font-semibold text-neutral-200 animate-link"
            href="https://www.instagram.com/p/DKa9eaBhsTQ/"
            target="_blank"
            rel="noopener noreferrer"
          >
            rudimental drumming
          </a>
          <span className="pointer-events-none brightness-75 absolute bottom-full left-0 z-50 px-1 w-full origin-top scale-98 translate-y-1 opacity-0 transition-all duration-200 ease-out group-hover/drum:translate-y-0 group-hover/drum:scale-100 group-hover/drum:opacity-100">
            <video
              ref={videoRef}
              src="/misc/drumming.mp4"
              poster="/misc/drumming-poster.webp"
              loop
              muted
              playsInline
              preload="none"
              className="relative w-full rounded-xl shadow-xl z-100 outline -outline-offset-1 outline-neutral-200/20"
            />
          </span>
        </span>
        . i'm sort of tall.
      </p>

      <p>
        you can reach out to me at{" "}
        <a
          href="mailto:hello@cnrad.dev"
          data-shimmer-text="hello@cnrad.dev"
          className={`text-neutral-200 hover:text-white font-semibold animate-link${
            shimmerEmail ? " shimmer-once" : ""
          }`}
        >
          hello@cnrad.dev
        </a>{" "}
        — or shoot me a message on X.
      </p>

      <div className="text-sm text-neutral-600 flex flex-col xs:flex-row gap-3 items-start">
        <p className="max-w-48 w-full">past iterations of this site:</p>
        <div className="flex-row gap-3 items-start w-full flex">
          <div className="flex flex-col group *:first:pt-0 *:last:pb-0 *:hit-area font-medium">
            {ITERATIONS.map((iter) => (
              <a
                key={iter.name}
                href={iter.href}
                target="_blank"
                rel="noreferrer noopener"
                className="group/link inline-flex items-center gap-1 text-neutral-400 transition-colors duration-150 ease-out hover:text-neutral-200 group-hover:not-hover:text-neutral-500"
              >
                {iter.name}
                <ExternalLink className="size-2.5 ml-1 scale-50 origin-left opacity-0 transition-all duration-200 ease-out group-hover/link:scale-100 group-hover/link:opacity-100" />
              </a>
            ))}
          </div>
          <div className="flex flex-col group *:first:pt-0 *:last:pb-0 font-medium ml-auto">
            {ITERATIONS.map((iter) => (
              <p
                key={iter.name}
                className="text-neutral-600 font-medium italic"
              >
                ({iter.year})
              </p>
            ))}
          </div>
        </div>
      </div>

      <div className="h-px w-full bg-neutral-900" />

      <div className="text-sm text-neutral-600 flex flex-col xs:flex-row gap-3 items-start">
        <h3 className="max-w-48 w-full">writing</h3>
        <div
          className="group relative flex flex-col [&>a:first-of-type]:pt-0 [&>a:last-of-type]:pb-0 w-full"
          onMouseLeave={() => setHlVisible(false)}
        >
          {/* Sliding hover highlight — a thin white line on the right edge that
              slides between rows and fades in/out. */}
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-0"
            initial={false}
            animate={{
              y: hlPos.top,
              height: hlPos.height,
              opacity: hlVisible ? 1 : 0,
            }}
            transition={{ duration: 0.2, ease: EASE }}
          >
            <div className="absolute right-1 top-1 bottom-1 w-0.5 rounded-full bg-white/50" />
          </motion.div>

          {WRITING.map((post) => (
            <Link
              key={post.slug}
              to={`/writing/${post.slug}`}
              onMouseEnter={(e) => {
                setHlPos({
                  top: e.currentTarget.offsetTop,
                  height: e.currentTarget.offsetHeight,
                });
                setHlVisible(true);
              }}
              className="relative z-10 flex flex-col gap-1 py-2 transition-opacity duration-300 ease-out group-hover:opacity-40 hover:opacity-100!"
            >
              <p className="text-sm font-medium text-neutral-200">
                {post.title}
              </p>
              <p className="text-xs text-neutral-500">{post.date}</p>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
