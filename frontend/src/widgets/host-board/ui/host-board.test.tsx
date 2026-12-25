import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSelection } from "@/features/host-commands";
import { ATTACKER, DEFENDER, hostFrame, hostGroup } from "../../../../testing/host-frames";
import { HostBoard } from "./host-board";

const FRAME = hostFrame({
  current_player: ATTACKER,
  groups: [
    hostGroup({ id: "g1", owner: ATTACKER, cells: [{ col: 0, row: 0 }] }),
    hostGroup({
      id: "g2",
      owner: DEFENDER,
      cells: [{ col: 1, row: 0 }],
      category: { id: "c2", name: "Спорт" },
    }),
    hostGroup({
      id: "g3",
      owner: DEFENDER,
      cells: [{ col: 2, row: 2 }],
      category: { id: "c3", name: "Еда" },
    }),
  ],
  legal_attacks: { g1: ["g2"] },
});

/** Invoke a button's React `onClick` directly, past the `disabled`
 * attribute that React itself honours before it ever reaches the handler.
 * It throws rather than no-ops if the handle is gone, so a React upgrade
 * that moved it fails here instead of making the test vacuous. */
function press(node: HTMLElement): void {
  const key = Object.keys(node).find((name) => name.startsWith("__reactProps$"));
  if (key === undefined) throw new Error(`no React props handle on ${node.dataset.testid}`);
  const props = (node as unknown as Record<string, { onClick?: () => void }>)[key];
  if (props?.onClick === undefined) throw new Error("button has no onClick");
  props.onClick();
}

describe("HostBoard", () => {
  beforeEach(() => {
    useSelection.getState().clear();
  });

  it("names every category, including another player's secret", () => {
    // §9.2: «Поле целиком со всеми категориями, включая чужие секреты» —
    // the exact opposite of the stage screen, and the reason the two
    // frames are different types.
    render(<HostBoard frame={FRAME} onDeclare={vi.fn()} />);
    expect(screen.getByText("Спорт")).toBeInTheDocument();
    expect(screen.getByText("Еда")).toBeInTheDocument();
    expect(screen.queryByText("Секрет")).toBeNull();
  });

  it("fills each group with its owner's colour", () => {
    // §9.1's colour rule binds the console as hard as it binds the
    // projector: the operator narrates ownership out loud and the two
    // screens have to agree. `colourOf` was widened to serve both boards,
    // and until now only the stage half was held. Kills on: a constant
    // fill, or looking the owner up in the wrong list.
    render(<HostBoard frame={FRAME} onDeclare={vi.fn()} />);
    expect(screen.getByTestId("group-g1")).toHaveStyle({ background: "#e4572e" });
    expect(screen.getByTestId("group-g2")).toHaveStyle({ background: "#2e86e4" });
  });

  it("offers only groups that can attack as a first click", () => {
    // H2: `legal_attacks` has one key, so every other group is inert.
    render(<HostBoard frame={FRAME} onDeclare={vi.fn()} />);
    expect(screen.getByTestId("group-g1")).toBeEnabled();
    expect(screen.getByTestId("group-g2")).toBeDisabled();
    expect(screen.getByTestId("group-g3")).toBeDisabled();
  });

  it("dims illegal targets once an attacker is picked", async () => {
    // §9.2: «нелегальные цели гаснут, ярко только ортогонально смежные
    // чужие». Kills on: leaving every group bright and checking on click —
    // the operator would aim at a target that then refuses.
    render(<HostBoard frame={FRAME} onDeclare={vi.fn()} />);
    await userEvent.click(screen.getByTestId("group-g1"));
    expect(screen.getByTestId("group-g2")).toHaveAttribute("data-legal", "true");
    expect(screen.getByTestId("group-g3")).toHaveAttribute("data-legal", "false");
    expect(screen.getByTestId("group-g3")).toBeDisabled();
  });

  it("declares the attack on the second click", async () => {
    const onDeclare = vi.fn();
    render(<HostBoard frame={FRAME} onDeclare={onDeclare} />);
    await userEvent.click(screen.getByTestId("group-g1"));
    await userEvent.click(screen.getByTestId("group-g2"));
    expect(onDeclare).toHaveBeenCalledWith("g1", "g2");
  });

  it("cannot declare an illegal attack even when the click is forced", async () => {
    // H2 from the other side: this is the property, not the dimming.
    // Kills on: rendering an illegal target as a live button.
    const onDeclare = vi.fn();
    render(<HostBoard frame={FRAME} onDeclare={onDeclare} />);
    await userEvent.click(screen.getByTestId("group-g1"));
    await userEvent.click(screen.getByTestId("group-g3"));
    expect(onDeclare).not.toHaveBeenCalled();
  });

  it("refuses an illegal target in the handler, not only in the markup", async () => {
    // The test above is stopped by `disabled` — React never calls the
    // handler for a disabled button, so it proves the dimming and nothing
    // about the code behind it. This one invokes the handler directly, so
    // H2 is held by the logic as well as by the attribute. Kills on:
    // dropping the `targets.includes` guard, which leaves the whole ruling
    // resting on one CSS-adjacent attribute.
    const onDeclare = vi.fn();
    render(<HostBoard frame={FRAME} onDeclare={onDeclare} />);
    await userEvent.click(screen.getByTestId("group-g1"));
    press(screen.getByTestId("group-g3"));
    expect(onDeclare).not.toHaveBeenCalled();
    // …and the same forcing does declare a legal one, so the assertion
    // above cannot pass merely because the forcing stopped working.
    press(screen.getByTestId("group-g2"));
    expect(onDeclare).toHaveBeenCalledWith("g1", "g2");
  });

  it("lets the operator change their mind by re-picking the attacker", async () => {
    const onDeclare = vi.fn();
    render(<HostBoard frame={FRAME} onDeclare={onDeclare} />);
    await userEvent.click(screen.getByTestId("group-g1"));
    await userEvent.click(screen.getByTestId("group-g1"));
    expect(onDeclare).not.toHaveBeenCalled();
    expect(screen.getByTestId("group-g1")).toHaveAttribute("data-selected", "false");
  });

  it("does not strand the board when the selected group merges away", async () => {
    // The operator picks a group, a capture lands, and that group is gone
    // from the next frame. Kills on: trusting the remembered id — every
    // button would disable, and the click that clears a selection is on
    // the group that no longer exists, so the console sticks with no way
    // out but a reload.
    const { rerender } = render(<HostBoard frame={FRAME} onDeclare={vi.fn()} />);
    await userEvent.click(screen.getByTestId("group-g1"));
    expect(screen.getByTestId("group-g1")).toHaveAttribute("data-selected", "true");

    const merged = hostFrame({
      groups: [
        hostGroup({ id: "g9", owner: DEFENDER, cells: [{ col: 0, row: 0 }] }),
        hostGroup({ id: "g3", owner: DEFENDER, cells: [{ col: 2, row: 2 }] }),
      ],
      legal_attacks: { g9: ["g3"] },
    });
    rerender(<HostBoard frame={merged} onDeclare={vi.fn()} />);

    expect(screen.getByTestId("group-g9")).toBeEnabled();
  });

  it("offers nothing at all when no attack is legal", () => {
    // A stuck console is the intended failure (H2's cost note), and it
    // must not be a crash.
    render(<HostBoard frame={hostFrame({ legal_attacks: {} })} onDeclare={vi.fn()} />);
    expect(screen.getByTestId("group-g1")).toBeDisabled();
  });

  it("stays usable when the server sends a group with no cells", () => {
    // A cell-less group is a server bug, but this board is the operator's
    // live input surface: it has to keep every other group clickable
    // rather than collapse the grid mid-show.
    //
    // It draws nothing, and that is the point rather than an omission: a
    // group owning no cell has no square on the board that is honestly
    // its, and the old layout handed it the top-left one — the same
    // covering of somebody else's cell this board no longer does.
    // Kills on: falling back to a placeholder slot, which would paint over
    // whoever really owns it.
    const frame = hostFrame({
      groups: [
        hostGroup({ id: "g1", owner: ATTACKER, cells: [] }),
        hostGroup({ id: "g2", owner: DEFENDER, cells: [{ col: 0, row: 0 }] }),
      ],
      legal_attacks: { g2: ["g1"] },
    });
    const { container } = render(<HostBoard frame={frame} onDeclare={vi.fn()} />);

    expect(screen.queryByTestId("group-g1")).toBeNull();
    expect(container.querySelector('[data-cell="0,0"]')).toHaveAttribute("data-group", "g2");
    expect(screen.getByTestId("group-g2")).toBeEnabled();
  });

  it("never covers a cell another group owns", () => {
    // An L-shaped group's bounding box swallows the notch: here that is
    // (1,1), which belongs to g2. Laying a group out by that box paints its
    // button over the neighbour's cell — and because this board is the
    // operator's input surface, the click that lands there declares an
    // attack from the wrong group, silently and without a refusal.
    // Kills on: one button per group, positioned at the bounding box.
    const frame = hostFrame({
      board: { width: 2, height: 2 },
      groups: [
        hostGroup({
          id: "g1",
          owner: ATTACKER,
          cells: [
            { col: 0, row: 0 },
            { col: 1, row: 0 },
            { col: 0, row: 1 },
          ],
        }),
        hostGroup({
          id: "g2",
          owner: DEFENDER,
          cells: [{ col: 1, row: 1 }],
          category: { id: "c2", name: "Спорт" },
        }),
      ],
      legal_attacks: { g1: ["g2"] },
    });
    const { container } = render(<HostBoard frame={frame} onDeclare={vi.fn()} />);

    const notch = container.querySelectorAll('[data-cell="1,1"]');
    expect(notch).toHaveLength(1);
    expect(notch[0]).toHaveAttribute("data-group", "g2");
  });

  it("names a corner group once, in a cell the group owns", () => {
    // Two ways to get this wrong, and the board has had both. Centred in
    // the bounding box, an L-shaped group's name lands on the notch —
    // a cell belonging to somebody else, so the operator reads the wrong
    // theme over the wrong colour. Repeated on every cell, a three-cell
    // group shouts its name three times.
    //
    // `getByText` throws on a second match, so it holds the "once" half;
    // the ownership assertion holds the other. This is what `labelAnchor`
    // has always done for the stage — «so an L-shaped group never labels
    // itself over its neighbour».
    const frame = hostFrame({
      board: { width: 2, height: 2 },
      groups: [
        hostGroup({
          id: "g1",
          owner: ATTACKER,
          cells: [
            { col: 0, row: 0 },
            { col: 1, row: 0 },
            { col: 0, row: 1 },
          ],
        }),
        hostGroup({
          id: "g2",
          owner: DEFENDER,
          cells: [{ col: 1, row: 1 }],
          category: { id: "c2", name: "Спорт" },
        }),
      ],
      legal_attacks: { g1: ["g2"] },
    });
    render(<HostBoard frame={frame} onDeclare={vi.fn()} />);

    const named = screen.getByText("Кино").closest("[data-cell]");
    expect(named).toHaveAttribute("data-group", "g1");
  });

  it("marks the picked group by its outline, not by a ring round each cell", async () => {
    // §9.1: a group of N cells reads as one object, and that binds the
    // selection too. A CSS ring belongs to the box it is drawn on, so once
    // the board became one button per cell it drew a ring round every cell
    // of the picked group — three boxes where the operator picked one
    // thing. The outline already knows the group's true shape, and the
    // stage already says "this one" by stroking it white.
    // Kills on: `ring-*` on the cell buttons.
    const frame = hostFrame({
      board: { width: 2, height: 2 },
      groups: [
        hostGroup({
          id: "g1",
          owner: ATTACKER,
          cells: [
            { col: 0, row: 0 },
            { col: 1, row: 0 },
            { col: 0, row: 1 },
          ],
        }),
        hostGroup({
          id: "g2",
          owner: DEFENDER,
          cells: [{ col: 1, row: 1 }],
          category: { id: "c2", name: "Спорт" },
        }),
      ],
      legal_attacks: { g1: ["g2"] },
    });
    const { container } = render(<HostBoard frame={frame} onDeclare={vi.fn()} />);
    await userEvent.click(screen.getByTestId("group-g1"));

    expect(container.querySelector('[data-outline="g1"]')).toHaveAttribute("stroke", "#ffffff");
    expect(container.querySelector('[data-outline="g2"]')).toHaveAttribute("stroke", "#0b0d12");
    expect(container.querySelectorAll('[data-group="g1"][class*="ring"]')).toHaveLength(0);
  });

  it("draws one outline per group, not one per cell", () => {
    // §9.1's rule applies to this board too: a group of N cells has to
    // read as one object.
    const frame = hostFrame({
      board: { width: 3, height: 1 },
      groups: [
        hostGroup({
          id: "g1",
          cells: [
            { col: 0, row: 0 },
            { col: 1, row: 0 },
          ],
        }),
      ],
      legal_attacks: {},
    });
    const { container } = render(<HostBoard frame={frame} onDeclare={vi.fn()} />);
    expect(container.querySelectorAll("[data-outline]")).toHaveLength(1);
  });
});
