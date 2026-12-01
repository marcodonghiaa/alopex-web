import { act, render, screen, within } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/demo/mode", () => ({ isDemoMode: () => false }));

import {
  SettingsMenuList,
  SettingsPageFrame,
  SettingsSidebar,
  settingsTitle,
} from "./settings-nav";

// The real router, so active states (aria-current) are what users get.
async function at(url: string, ui: React.ReactNode) {
  const root = createRootRoute({ component: Outlet });
  const paths = [
    "/",
    "/settings",
    "/settings/overview",
    "/settings/app",
    "/settings/personalization",
    "/settings/security",
    "/settings/account",
    "/settings/import",
    "/rules",
  ];
  const router = createRouter({
    routeTree: root.addChildren(
      paths.map((path) =>
        createRoute({ getParentRoute: () => root, path, component: () => <>{ui}</> }),
      ),
    ),
    history: createMemoryHistory({ initialEntries: [url] }),
    scrollRestoration: true, // as the app: a same-URL click restores the scroll, not the anchor
  });
  await act(() => router.load());
  render(<RouterProvider router={router} />);
  await screen.findAllByRole("link");
  return router;
}

describe("SettingsSidebar", () => {
  // polish-4 V6: on Rules you are still in Personalization; its row keeps the selected fill.
  it("keeps Personalization lit on its Rules sub-page", async () => {
    await at("/rules", <SettingsSidebar backTo={{ to: "/", search: {} }} />);
    const nav = within(screen.getByRole("navigation", { name: "Settings" }));
    expect(nav.getByRole("link", { name: "Personalization" })).toHaveClass("bg-sidebar-accent");
    expect(nav.getByRole("link", { name: "Rules" })).toHaveAttribute("aria-current", "page");
    expect(nav.getByRole("link", { name: "App" })).not.toHaveClass("bg-sidebar-accent");
  });

  // polish-4 C1: Categories is an anchor; pressing it again after scrolling away scrolls back
  // instead of doing nothing (same URL, so the router doesn't move).
  it("scrolls back to Categories when pressed again on its own anchor", async () => {
    const scroll = vi.fn();
    await at(
      "/settings/personalization#categories",
      <>
        <SettingsSidebar backTo={{ to: "/", search: {} }} />
        <h2
          id="categories"
          ref={(el) => {
            if (el) el.scrollIntoView = scroll;
          }}
        >
          Categories
        </h2>
      </>,
    );
    act(() => screen.getByRole("link", { name: "Categories" }).click());
    await new Promise((r) => setTimeout(r, 50));
    // The router's own hash scroll passes `true`, and in a browser it restores the saved
    // window scroll instead; only our handler asks for { block: "start" }.
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
  });
});

describe("settingsTitle", () => {
  // Phone top bar: a settings page names itself; Back moved there from the page.
  it("names Settings and each section, and nothing outside Settings", () => {
    expect(settingsTitle("/settings")).toBe("Settings");
    expect(settingsTitle("/settings/security")).toBe("Security");
    expect(settingsTitle("/settings/import")).toBe("Import");
    expect(settingsTitle("/accounts")).toBeUndefined();
  });

  it("leaves Back to the top bar: the page has no back link of its own", () => {
    render(<SettingsPageFrame title="App">x</SettingsPageFrame>);
    expect(screen.getByRole("heading", { name: "App" })).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

// more-score M2: the phone Settings list read like a help index: one group, rows two or three
// lines tall. fails_when=a row carries a hint line, or all sections share one group
describe("SettingsMenuList", () => {
  it("lists one-line rows in iOS Settings groups", async () => {
    await at("/settings", <SettingsMenuList />);
    const groups = [...document.querySelectorAll(".rounded-lg")].map((g) =>
      [...g.querySelectorAll("a")].map((a) => a.textContent),
    );
    expect(groups).toEqual([
      ["General"],
      ["App", "Personalization", "Import"],
      ["Security", "Account"],
    ]);
    for (const a of screen.getAllByRole("link")) expect(a.querySelectorAll("span")).toHaveLength(1);
  });
});

// more-score M8/M9: section widths jumped between 384, 576 and 960px on desktop; 40px gaps on a
// phone left sub-pages sparse. fails_when=the frame drops its single column width or phone gap
describe("SettingsPageFrame", () => {
  it("gives every settings page one column width and a tighter gap on phones", () => {
    const { container } = render(<SettingsPageFrame title="App">x</SettingsPageFrame>);
    expect(container.firstElementChild).toHaveClass("max-w-2xl", "space-y-8", "md:space-y-10");
  });
});
