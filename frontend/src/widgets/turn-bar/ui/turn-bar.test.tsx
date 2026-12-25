import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ATTACKER, DEFENDER, player, stageFrame } from "../../../../testing/frames";
import { TurnBar } from "./turn-bar";

describe("TurnBar", () => {
  it("says whose move the room is waiting on", () => {
    render(<TurnBar frame={stageFrame({ current_player: DEFENDER })} />);
    expect(screen.getByTestId(`turn-${DEFENDER}`)).toHaveAttribute("data-current", "true");
    expect(screen.getByTestId(`turn-${ATTACKER}`)).toHaveAttribute("data-current", "false");
    expect(screen.getByText("ходит")).toBeInTheDocument();
  });

  it("names everyone, not only the one who is up", () => {
    // The other half of the problem: the board is coloured rectangles and
    // nothing on the projector said whose colour was whose. Kills on:
    // rendering the current player alone.
    render(<TurnBar frame={stageFrame()} />);
    expect(screen.getByText("Аня")).toBeInTheDocument();
    expect(screen.getByText("Борис")).toBeInTheDocument();
  });

  it("marks nobody when nobody is up", () => {
    // SETUP, and the beat after the match is won. Kills on: emphasising by
    // dimming everyone else, which leaves the whole row at 40% and reads
    // as a broken screen rather than as «ход ничей».
    render(<TurnBar frame={stageFrame({ current_player: null })} />);
    expect(screen.queryByText("ходит")).toBeNull();
    expect(screen.getByTestId(`turn-${ATTACKER}`)).toHaveClass("opacity-100");
  });

  it("keeps an eliminated player on the bar, struck out", () => {
    const frame = stageFrame({
      players: [player(), player({ id: DEFENDER, name: "Борис", eliminated: true })],
    });
    render(<TurnBar frame={frame} />);
    expect(screen.getByTestId(`turn-${DEFENDER}`)).toHaveAttribute("data-eliminated", "true");
    expect(screen.getByText("Борис")).toHaveClass("line-through");
  });

  it("draws nothing before anyone has joined", () => {
    // A row of nothing still takes its padding out of the board's height.
    render(<TurnBar frame={stageFrame({ players: [], current_player: null })} />);
    expect(screen.queryByTestId("turn-bar")).toBeNull();
  });
});
