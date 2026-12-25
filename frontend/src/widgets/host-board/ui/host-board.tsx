import { labelAnchor, outlinePath } from "@/entities/board";
import { colourOf, inkOn } from "@/entities/match";
import { useSelection } from "@/features/host-commands";
import type { HostFrame } from "@/shared/api";

const CELL = 100;
const THICK = 10;

export interface HostBoardProps {
  frame: HostFrame;
  onDeclare: (attackingGroup: string, defendingGroup: string) => void;
}

/** §9.2 between duels. Everything clickable here is derived from
 * `legal_attacks` (H2): the adjacency rule is not checked on this screen,
 * it is made unreachable. */
export function HostBoard({ frame, onDeclare }: HostBoardProps) {
  const remembered = useSelection((state) => state.selected);
  const select = useSelection((state) => state.select);
  const clear = useSelection((state) => state.clear);

  // A remembered selection the newest frame no longer contains is stale:
  // the group merged away while it was picked (§9.1's capture). Treating
  // it as live would leave `targets` empty and every group disabled — and
  // the one click that clears a selection is on the group that has just
  // ceased to exist, so the board would be stuck with no way out. H1
  // makes the frame the authority, and this is what that means here.
  const selected =
    remembered !== null && frame.groups.some((group) => group.id === remembered)
      ? remembered
      : null;

  const targets = selected === null ? [] : (frame.legal_attacks[selected] ?? []);
  const canAttack = (groupId: string) => (frame.legal_attacks[groupId] ?? []).length > 0;

  function click(groupId: string): void {
    if (selected === null) {
      if (canAttack(groupId)) select(groupId);
      return;
    }
    if (groupId === selected) {
      clear();
      return;
    }
    if (targets.includes(groupId)) {
      onDeclare(selected, groupId);
      clear();
    }
  }

  return (
    <div className="relative h-full w-full p-4">
      {/* One button per cell, never one per group. A group is only
          sometimes a rectangle, and laying it out by its bounding box put
          an L-shaped group's button over the neighbour occupying the
          notch. On an input surface that is not a cosmetic error: the
          click that lands there declares an attack from the wrong group,
          silently, because the frame says that attack is legal — just not
          the one the operator aimed at.

          No gap, for the reason the stage has none: what separates two
          groups is the outline below, stroked in the page's own
          background. A CSS gap would cut that same gutter through the
          middle of a group as well, and a group has to read as one
          object (§9.1). */}
      <div
        className="grid h-full w-full"
        style={{
          gridTemplateColumns: `repeat(${frame.board.width}, 1fr)`,
          gridTemplateRows: `repeat(${frame.board.height}, 1fr)`,
        }}
      >
        {frame.groups.flatMap((group) => {
          const colour = colourOf(frame, group.owner);
          const isSelected = group.id === selected;
          const legal = targets.includes(group.id);
          // Two states, and only two: a live click target, or dimmed and
          // inert. There is no third "clickable but will be refused".
          const live = selected === null ? canAttack(group.id) : isSelected || legal;
          // Where the name goes, and the cell that stands for the group.
          // `labelAnchor` is the stage's own choice — the cell nearest the
          // group's centroid — so the two screens name a group in the same
          // place, and an L-shaped group never labels itself over the
          // neighbour sitting in its notch.
          const anchor = labelAnchor(group.cells, CELL);

          return group.cells.map((cell) => {
            const isAnchor = cell.col === anchor.col && cell.row === anchor.row;

            return (
              <button
                key={`${group.id}:${cell.col},${cell.row}`}
                type="button"
                data-testid={isAnchor ? `group-${group.id}` : undefined}
                data-group={group.id}
                data-cell={`${cell.col},${cell.row}`}
                data-selected={isSelected}
                data-legal={selected === null ? undefined : legal}
                disabled={!live}
                onClick={() => click(group.id)}
                style={{
                  background: colour,
                  color: inkOn(colour),
                  gridColumn: cell.col + 1,
                  gridRow: cell.row + 1,
                }}
                className="font-display text-xl uppercase transition-opacity disabled:opacity-25"
              >
                {isAnchor ? (group.category.name ?? "—") : null}
              </button>
            );
          });
        })}
      </div>

      {/* The true shapes, drawn over the buttons and deliberately inert.
          `h-full w-full` is load-bearing, not decoration: an `<svg>` is a
          replaced element with an intrinsic ratio from its viewBox, so
          `inset-4` alone leaves the height to that ratio and the bottom
          inset is dropped as over-constrained. On a 4x3 board in a 1440
          window that made the overlay 1056px tall inside a 758px grid, and
          every outline landed across the middle of a button instead of on
          its edge. `Board` on the stage always sized it this way. */}
      <svg
        viewBox={`0 0 ${frame.board.width * CELL} ${frame.board.height * CELL}`}
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-4 h-[calc(100%-2rem)] w-[calc(100%-2rem)]"
        aria-hidden="true"
      >
        {frame.groups.map((group) => (
          <path
            key={group.id}
            data-outline={group.id}
            d={outlinePath(group.cells, CELL)}
            fill="none"
            // The picked group, said the way the stage says it (§9.1's
            // `highlighted`). A CSS ring would belong to one cell's box,
            // and the operator picked a group, not a square.
            stroke={group.id === selected ? "#ffffff" : "#0b0d12"}
            strokeWidth={THICK}
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </div>
  );
}
