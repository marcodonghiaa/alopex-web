import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GroupedList } from "./grouped-list";

// polish F2: the list clips its overflow (rounded corners), so a focus outline drawn outside a
// full-width row was cut away: Tab onto a settings row showed no focus at all.
// fails_when=focus outlines of the rows inside are not drawn inset
describe("GroupedList", () => {
  it("draws its rows' focus outline inside the row, where the clip can't hide it", () => {
    const { container } = render(<GroupedList />);
    expect(container.firstElementChild).toHaveClass(
      "overflow-hidden",
      "[&_:focus-visible]:-outline-offset-2",
      "[&_:focus-within]:-outline-offset-2",
    );
  });
});
