import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Switch } from "./switch";

const track = () => screen.getByRole("switch").nextElementSibling!;

// protects=polish-4 V1/A2/A4: the shared switch follows Arctic Ledger (ink, not gain green),
// its off state is visible (WCAG 1.4.11) and it holds still under reduced motion
describe("Switch", () => {
  it("is ink when on, never the gain green", () => {
    render(<Switch aria-label="x" defaultChecked />);
    expect(track()).toHaveClass("peer-checked:bg-(--switch-on)");
    expect(track().className).not.toMatch(/positive/);
  });

  // more-score M6: in dark mode the ink track is white, and a black knob on it read as off.
  // fails_when=the knob takes the ink's foreground colour when on
  it("keeps a white knob in both states, as iOS does", () => {
    render(<Switch aria-label="x" defaultChecked />);
    expect(track()).toHaveClass("after:bg-white");
    expect(track().className).not.toMatch(/peer-checked:after:bg-/);
  });

  it("draws the off track dark enough to see on a white row", () => {
    render(<Switch aria-label="x" />);
    expect(track()).toHaveClass("bg-(--switch-off)");
  });

  it("drops its slide under reduced motion", () => {
    render(<Switch aria-label="x" />);
    expect(track()).toHaveClass(
      "motion-reduce:transition-none",
      "motion-reduce:after:transition-none",
    );
  });
});
