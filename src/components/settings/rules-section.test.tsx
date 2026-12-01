import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

import { RulesSection } from "./rules-section";

// protects=Rules left the sidebar for Settings, so this row is now its way in;
// fails_when=the row goes or points somewhere else
describe("RulesSection", () => {
  it("links to the Rules page under a Rules heading", () => {
    render(<RulesSection />);
    expect(screen.getByRole("heading", { level: 2, name: "Rules" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Category rules/ })).toHaveAttribute("href", "/rules");
  });

  // polish-4 V5: Categories and Rules are sibling sections on Personalization: same 18px title.
  it("titles the section like Categories", () => {
    render(<RulesSection />);
    expect(screen.getByRole("heading", { level: 2 })).toHaveClass(
      "text-lg",
      "font-semibold",
      "text-foreground",
    );
  });

  // Settings regroup: an iOS group like its siblings, as wide as the page frame.
  it("is a settings group without its own width cap", () => {
    render(<RulesSection />);
    const region = screen.getByRole("region", { name: "Rules" });
    expect(region).toHaveAttribute("id", "rules");
    expect(region.querySelector("[class*='max-w-']")).toBeNull();
  });
});
