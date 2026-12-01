import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ErrorComponentProps } from "@tanstack/react-router";

const invalidate = vi.fn();
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useRouter: () => ({ invalidate }),
}));

import { Route } from "./__root";

const ErrorPage = Route.options.errorComponent as (p: ErrorComponentProps) => React.JSX.Element;

describe("error page Try again", () => {
  const reload = vi.fn();
  const original = window.location;
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...original, reload },
    });
  });
  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: original });
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  // Regression: after a page's code failed to download, "Try again" re-rendered
  // the same failed import and never recovered. The browser keeps a failed
  // module import, so only a full reload fetches it again.
  it.each([
    "Failed to fetch dynamically imported module: https://x/assets/reports-abc.js", // Chrome
    "error loading dynamically imported module: https://x/assets/reports-abc.js", // Firefox
    "Importing a module script failed.", // Safari
  ])("reloads the page when the page's code failed to load (%s)", async (message) => {
    const reset = vi.fn();
    render(
      <ErrorPage error={new TypeError(message)} reset={reset} info={{ componentStack: "" }} />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(reload).toHaveBeenCalledTimes(1);
    expect(invalidate).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it("retries in place for any other error", async () => {
    const reset = vi.fn();
    render(<ErrorPage error={new Error("boom")} reset={reset} info={{ componentStack: "" }} />);

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});

// H351: og:image and twitter:image named the author's domain on every self-hosted copy.
describe("link-preview tags", () => {
  it("never point at another site's domain", () => {
    const head = (Route.options.head as () => { meta: Array<Record<string, string>> })();
    const images = head.meta.filter(
      (m) => m["property"] === "og:image" || m["name"] === "twitter:image",
    );
    expect(images).toHaveLength(2);
    for (const m of images) expect(m["content"]).toMatch(/^\/og-image\.png$/);
  });
});

// N12: the dark status bar was pure black over a blue-black page, a visible strip.
// fails_when=theme-color differs from the --background token of its scheme
describe("status bar colour", () => {
  it("matches the page background in each scheme", () => {
    const head = (Route.options.head as () => { meta: Array<Record<string, string>> })();
    const theme = Object.fromEntries(
      head.meta.filter((m) => m["name"] === "theme-color").map((m) => [m["media"], m["content"]]),
    );
    // oklch(0.985 0.003 230) and oklch(0.15 0.008 240) in styles.css, as sRGB hex.
    expect(theme).toEqual({
      "(prefers-color-scheme: light)": "#f8fafc",
      "(prefers-color-scheme: dark)": "#080c0e",
    });
  });
});
