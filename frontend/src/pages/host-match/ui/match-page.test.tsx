import { act, screen } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeSocketFactory } from "../../../../testing/fake-socket";
import {
  ATTACKER,
  DEFENDER,
  hostDuel,
  hostFrame,
  player,
  timing,
} from "../../../../testing/host-frames";
import { renderWithQuery } from "../../../../testing/query";
import { server } from "../../../../testing/server";
import { MatchPage } from "./match-page";

const MATCH = "33333333-3333-3333-3333-333333333333";

const ROSTER = [
  player({ id: ATTACKER, name: "Аня", colour: "#e4572e" }),
  player({ id: DEFENDER, name: "Боря", colour: "#2e86e4" }),
];

function mount() {
  server.use(
    http.get(`/api/matches/${MATCH}`, () =>
      HttpResponse.json({ frame: hostFrame(), stage_token: "tok-123" }),
    ),
    http.get("/api/library/categories", () => HttpResponse.json([])),
  );
  const { factory, sockets } = fakeSocketFactory();
  renderWithQuery(<MatchPage matchId={MATCH} socketFactory={factory} />);
  act(() => {
    sockets[0]?.open();
  });
  return {
    send: (frame: unknown) =>
      act(() => {
        sockets[0]?.deliver(frame);
      }),
  };
}

describe("MatchPage", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits before the first frame rather than drawing an empty console", () => {
    mount();
    expect(screen.getByText("Подключение")).toBeInTheDocument();
  });

  it("shows setup before the match has started", () => {
    const { send } = mount();
    send(hostFrame({ status: "setup" }));
    expect(screen.getByRole("button", { name: "Добавить игрока" })).toBeInTheDocument();
  });

  it("shows the board between duels", () => {
    const { send } = mount();
    send(hostFrame({ status: "running", duel: null }));
    expect(screen.getByTestId("group-g1")).toBeInTheDocument();
  });

  it("switches to judging when a duel arrives", () => {
    const { send } = mount();
    send(hostFrame({ status: "running", duel: null }));
    send(hostFrame({ status: "running", duel: hostDuel({ phase: "running" }) }));
    expect(screen.getByTestId("answer")).toHaveTextContent("Титаник");
    expect(screen.queryByTestId("group-g1")).toBeNull();
  });

  it.each([
    ["setup", hostFrame({ status: "setup" })],
    ["board", hostFrame({ status: "running", duel: null })],
    ["judging", hostFrame({ status: "running", duel: hostDuel({ phase: "running" }) })],
    ["over", hostFrame({ status: "finished", duel: null })],
  ])("keeps the stage link reachable in the %s beat", async (_beat, frame) => {
    // It used to live on the setup screen alone, so it left the console
    // the moment the match started — and the address of the projector is
    // exactly what an operator needs again after a screen goes dark
    // mid-show.
    const { send } = mount();
    send(frame);
    // `findBy`, not `getBy`: the token comes from the snapshot query, not
    // from the socket, so the header fills in one tick after the frame.
    expect(await screen.findByTestId("stage-link")).toHaveAttribute(
      "href",
      expect.stringContaining("/stage/tok-123"),
    );
  });

  it.each([
    ["board", hostFrame({ status: "running", duel: null, players: ROSTER })],
    [
      "judging",
      hostFrame({
        status: "running",
        duel: hostDuel({ phase: "running" }),
        players: ROSTER,
      }),
    ],
  ])("names the players in the %s beat", (_beat, frame) => {
    // The board labels its rectangles with category names and says nobody's
    // name anywhere; judging names the two duellists and not the rest.
    const { send } = mount();
    send(frame);
    expect(screen.getByTestId("roster-Аня")).toBeInTheDocument();
    expect(screen.getByTestId("roster-Боря")).toBeInTheDocument();
  });

  it("names the winner when the match is over", () => {
    // `winner` was in the frame all along and the console printed only
    // «Игра окончена» — the operator read the result off the stage screen.
    const { send } = mount();
    send(hostFrame({ status: "finished", duel: null, players: ROSTER, winner: DEFENDER }));
    expect(screen.getByTestId("winner")).toHaveTextContent("Боря");
  });

  it("shows a refusal the operator can read", () => {
    // §6.3, and the reason `useHostMatch` keeps the ack at all.
    const { send } = mount();
    send(hostFrame({ status: "running", duel: null }));
    send({ kind: "ack", correlation_id: "c1", outcome: "rejected", reason: "not_adjacent" });
    expect(screen.getByText(/not_adjacent/)).toBeInTheDocument();
  });

  it("drives the judging clocks from the frame's server_now, not the browser's", () => {
    // §7.3 and R2, and the one wiring the type system cannot hold:
    // `MatchPage` hands `JudgingPanel` a `() => number`, and `Date.now`
    // type-checks exactly as well as the corrected clock does. Kills on:
    // passing the browser's clock — this machine is five minutes fast, so
    // an uncorrected console would show the attacker's whole 60-second
    // budget already burnt while the stage screen beside it reads 1:00.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-23T20:05:00Z"));
    const { send } = mount();
    send(
      hostFrame({
        server_now: "2026-08-23T20:00:00Z",
        status: "running",
        duel: hostDuel({
          phase: "running",
          timing: timing({
            anchor: "2026-08-23T20:00:00Z",
            remaining_ms: { [ATTACKER]: 60_000 },
          }),
        }),
      }),
    );
    expect(screen.getByTestId(`clock-${ATTACKER}`)).toHaveTextContent("1:00");
  });

  it("renders the answer, which is the console's alone to hold", () => {
    // The pairing test for the stage plan's R8: `HostDuelFrame` carries
    // `current_answer` and `StageDuelFrame` has no such field, so this is
    // the only surface it can ever reach.
    const { send } = mount();
    send(hostFrame({ status: "running", duel: hostDuel({ phase: "running" }) }));
    expect(screen.getByTestId("answer")).toHaveTextContent("Титаник");
  });
});
