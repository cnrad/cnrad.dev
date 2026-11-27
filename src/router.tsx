import { lazy, Suspense } from "react";
import { createBrowserRouter, redirect } from "react-router";
import { Layout } from "./routes/layout";

const Home = lazy(() =>
  import("./routes/home").then((m) => ({ default: m.Home })),
);
const Art = lazy(() =>
  import("./routes/art").then((m) => ({ default: m.Art })),
);
const Craft = lazy(() =>
  import("./routes/craft").then((m) => ({ default: m.Craft })),
);
const More = lazy(() =>
  import("./routes/more").then((m) => ({ default: m.More })),
);
const Scrollbars = lazy(() =>
  import("./routes/scrollbars").then((m) => ({ default: m.Scrollbars })),
);

// The 404 page carries its own fluid-ASCII canvas; almost no visit needs it, so
// it loads on demand rather than riding in the entry chunk.
const NotFoundPage = lazy(() =>
  import("./routes/not-found").then((m) => ({ default: m.NotFound })),
);

function NotFound() {
  return (
    <Suspense fallback={null}>
      <NotFoundPage />
    </Suspense>
  );
}

function SuspenseWrapper({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}

export const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <NotFound />,
    children: [
      {
        path: "/",
        element: (
          <SuspenseWrapper>
            <Home />
          </SuspenseWrapper>
        ),
      },
      {
        path: "/art",
        element: (
          <SuspenseWrapper>
            <Art />
          </SuspenseWrapper>
        ),
      },
      {
        path: "/craft",
        element: (
          <SuspenseWrapper>
            <Craft />
          </SuspenseWrapper>
        ),
      },
      {
        path: "/more",
        element: (
          <SuspenseWrapper>
            <More />
          </SuspenseWrapper>
        ),
      },
      {
        // Bare /writing isn't a page — bounce it to /more (where the writing
        // list lives). The loader redirects before anything renders.
        path: "/writing",
        loader: () => redirect("/more"),
      },
      {
        // The post itself renders as a full-screen overlay from the Layout
        // (see WritingOverlay); this route only needs to match the URL so the
        // Layout stays mounted underneath and doesn't fall through to NotFound.
        path: "/writing/:slug",
        element: null,
      },
    ],
  },
  {
    // A standalone piece — outside Layout, so none of the site chrome.
    path: "/scrollbars",
    element: (
      <SuspenseWrapper>
        <Scrollbars />
      </SuspenseWrapper>
    ),
  },
  {
    path: "*",
    element: <NotFound />,
  },
]);
