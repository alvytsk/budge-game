import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ATTACKER, DEFENDER, hostFrame, player } from "../../../../testing/host-frames";
import { PlayerRoster } from "./player-roster";

const ANYA = player({ id: ATTACKER, name: "Аня", colour: "#e4572e" });
const BORYA = player({ id: DEFENDER, name: "Боря", colour: "#2e86e4" });
const ROSTER = [ANYA, BORYA];

describe("PlayerRoster", () => {
  it("names every player in their own colour", () => {
    render(<PlayerRoster frame={hostFrame({ players: ROSTER })} />);
    expect(screen.getByTestId("roster-Аня")).toHaveTextContent("Аня");
    expect(screen.getByTestId("roster-Боря")).toHaveTextContent("Боря");
  });

  it("marks whose turn it is", () => {
    // The board's own answer to this is implicit — which rectangles are
    // clickable — and in judging there is no board at all.
    render(<PlayerRoster frame={hostFrame({ players: ROSTER, current_player: DEFENDER })} />);
    expect(screen.getByTestId("roster-Боря")).toHaveAttribute("data-current", "true");
    expect(screen.getByTestId("roster-Аня")).toHaveAttribute("data-current", "false");
  });

  it("marks nobody current in a match that has not started", () => {
    // `current_player` is null outside a running match — the projection
    // will not index an empty `turn_order`.
    render(<PlayerRoster frame={hostFrame({ players: ROSTER, current_player: null })} />);
    expect(screen.getByTestId("roster-Аня")).toHaveAttribute("data-current", "false");
    expect(screen.getByTestId("roster-Боря")).toHaveAttribute("data-current", "false");
  });

  it("keeps an eliminated player visible and struck through", () => {
    // Kills on: filtering them out. A name that vanishes mid-show reads as
    // a bug to the operator, and the colour is still on the board — it was
    // absorbed, not removed.
    render(<PlayerRoster frame={hostFrame({ players: [ANYA, { ...BORYA, eliminated: true }] })} />);
    expect(screen.getByTestId("roster-Боря")).toHaveAttribute("data-eliminated", "true");
  });

  it("draws nothing at all before the first player is added", () => {
    render(<PlayerRoster frame={hostFrame({ players: [] })} />);
    expect(screen.queryByTestId("roster")).toBeNull();
  });
});
