import { describe, expect, it, vi } from "vitest";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Sheet, SheetContent, SheetTitle } from "./sheet";

describe("PopoverContent", () => {
  // Regression: on phones the Rules "Category" list ran past the bottom of the
  // screen (popovers are position: fixed), so the last categories couldn't be
  // picked. jsdom has no layout, so check the cap itself: the content must be
  // no taller than the space Radix measured and scroll inside.
  it("caps its height to the available space and scrolls", () => {
    render(
      <Popover open>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent>Long list</PopoverContent>
      </Popover>,
    );

    const content = screen.getByText("Long list");

    expect(content).toHaveClass("max-h-(--radix-popover-content-available-height)");
    expect(content).toHaveClass("overflow-y-auto");
  });
});

// Regression: an open sheet cancels wheel and swipe outside itself, and a popover opened from it
// counts as outside, so the "Split this payment" box couldn't scroll with 4-5 people picked.
describe("PopoverContent scrolling", () => {
  const box = (props: React.ComponentProps<typeof PopoverContent> = {}) => (
    <Popover open>
      <PopoverTrigger>Open</PopoverTrigger>
      <PopoverContent {...props}>
        <p>Inside</p>
      </PopoverContent>
    </Popover>
  );
  const inSheet = (children: React.ReactNode) => (
    <Sheet open>
      <SheetContent aria-describedby={undefined}>
        <SheetTitle>Payment</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
  const inDialog = (children: React.ReactNode) => (
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Payment</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
  /** jsdom has no layout: say how tall the box is, and how much is in it. */
  const inside = ({ content }: { content: number }) => {
    const text = screen.getByText("Inside");
    Object.defineProperties(text.parentElement!, {
      scrollHeight: { value: content },
      clientHeight: { value: 400 },
    });
    return text;
  };
  const wheel = (el: Element) => {
    const event = createEvent.wheel(el, { deltaY: 100 });
    fireEvent(el, event);
    return event;
  };
  const swipe = (el: Element) => {
    const at = (clientY: number) => {
      const touches = [{ clientX: 50, clientY }];
      return { touches, changedTouches: touches };
    };
    fireEvent.touchStart(el, at(300));
    const event = createEvent.touchMove(el, at(200));
    fireEvent(el, event);
    return event;
  };

  for (const [where, wrap] of [
    ["sheet", inSheet],
    ["dialog", inDialog],
  ] as const)
    for (const [name, move] of [
      ["wheel", wheel],
      ["swipe", swipe],
    ] as const) {
      it(`lets a ${name} scroll a tall popover opened in a ${where}`, () => {
        render(wrap(box()));
        expect(move(inside({ content: 650 })).defaultPrevented).toBe(false);
      });

      it(`still blocks a ${name} outside a ${where}, or over a popover with nothing to scroll`, () => {
        render(wrap(box()));
        expect(move(inside({ content: 400 })).defaultPrevented).toBe(true);
        expect(move(document.body).defaultPrevented).toBe(true);
      });
    }

  it("changes nothing for a popover that isn't in a sheet", () => {
    const seen = vi.fn();
    document.addEventListener("wheel", seen);
    document.addEventListener("touchmove", seen);
    render(box());
    const text = inside({ content: 650 });
    expect(wheel(text).defaultPrevented).toBe(false);
    expect(swipe(text).defaultPrevented).toBe(false);
    expect(seen).toHaveBeenCalledTimes(2);
    document.removeEventListener("wheel", seen);
    document.removeEventListener("touchmove", seen);
  });

  it("still calls the caller's own wheel and touch handlers", () => {
    const onWheel = vi.fn();
    const onTouchMove = vi.fn();
    render(inSheet(box({ onWheel, onTouchMove })));
    const text = inside({ content: 650 });
    wheel(text);
    swipe(text);
    expect(onWheel).toHaveBeenCalledOnce();
    expect(onTouchMove).toHaveBeenCalledOnce();
  });
});
