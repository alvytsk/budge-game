import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { renderWithQuery } from "../../../../testing/query";
import { server } from "../../../../testing/server";
import { HomePage } from "./home-page";

const ANYA = "11111111-1111-1111-1111-111111111111";
const BORYA = "22222222-2222-2222-2222-222222222222";

const MATCH = {
  id: "33333333-3333-3333-3333-333333333333",
  status: "running",
  winner_id: null,
  last_seq: 12,
  players: [
    { id: ANYA, name: "Аня", colour: "#e4572e", eliminated: false },
    { id: BORYA, name: "Борис", colour: "#2e86e4", eliminated: true },
  ],
  board: { width: 4, height: 3 },
  player_count: 2,
  created_at: "2026-08-29T17:00:00Z",
  last_event_at: "2026-08-29T17:25:00Z",
  duels: 3,
  archived: false,
};

/** The list and the archive are two queries behind one path, so a test
 * that cares about both has to answer by query string. */
function listing(active: unknown[], archived: unknown[] = []) {
  return http.get("/api/matches", ({ request }) =>
    HttpResponse.json(
      new URL(request.url).searchParams.get("archived") === "true" ? archived : active,
    ),
  );
}

describe("HomePage", () => {
  it("lists the matches the server knows about", async () => {
    server.use(listing([MATCH]));
    renderWithQuery(<HomePage />);
    expect(await screen.findByText("Аня")).toBeInTheDocument();
    expect(screen.getByText("Борис")).toBeInTheDocument();
  });

  it("says so plainly when there are none", async () => {
    // Kills on: an empty list rendering as blank space, which reads as a
    // broken screen rather than a fresh install.
    server.use(listing([]));
    renderWithQuery(<HomePage />);
    expect(await screen.findByText("Партий пока нет")).toBeInTheDocument();
  });

  it("describes the match, not only its status", async () => {
    // A dozen rows reading «сборка» are a dozen rows the operator cannot
    // tell apart. Kills on: a row that names the status and the players
    // and nothing else — which is what it was.
    server.use(listing([MATCH]));
    renderWithQuery(<HomePage />);
    expect(await screen.findByText("4×3")).toBeInTheDocument();
    expect(screen.getByText("2 игрока")).toBeInTheDocument();
    expect(screen.getByTestId(`duels-${MATCH.id}`)).toHaveTextContent("3 дуэли");
    // Twenty-five minutes between creation and the last event.
    expect(screen.getByTestId(`span-${MATCH.id}`)).toHaveTextContent("25 минут");
  });

  it("says nothing about the length of a match that never ran", async () => {
    // Kills on: printing «0 минут» for every abandoned board — a number
    // that reads as a measurement rather than as nothing having happened.
    server.use(listing([{ ...MATCH, last_event_at: null, duels: 0 }]));
    renderWithQuery(<HomePage />);
    await screen.findByText("4×3");
    expect(screen.queryByTestId(`span-${MATCH.id}`)).toBeNull();
    expect(screen.getByTestId(`duels-${MATCH.id}`)).toHaveTextContent("0 дуэлей");
  });

  it("names the winner in their own colour", async () => {
    // The list has carried `winner_id` from the start and had no way to
    // turn it into a name — the players had no ids on them.
    server.use(listing([{ ...MATCH, status: "finished", winner_id: ANYA }]));
    renderWithQuery(<HomePage />);
    expect(await screen.findByTestId(`winner-${MATCH.id}`)).toHaveTextContent("победитель Аня");
  });

  it("puts a match away only after the question is answered", async () => {
    const sent: unknown[] = [];
    server.use(
      listing([MATCH]),
      http.post(`/api/matches/${MATCH.id}/archive`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ outcome: "accepted" });
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithQuery(<HomePage />);
    await userEvent.click(await screen.findByTestId(`archive-${MATCH.id}`));
    expect(sent).toEqual([]);

    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(screen.getByTestId(`archive-${MATCH.id}`));
    await waitFor(() => expect(sent).toEqual([{ archived: true }]));
  });

  it("shows the archive on its own, and brings a match back without asking", async () => {
    // Kills on: one list with both halves in it — putting a match away
    // would leave the row on screen and look as if nothing had happened.
    // And on a confirmation for the restore: nothing is lost by it.
    const sent: unknown[] = [];
    const put_away = { ...MATCH, archived: true };
    server.use(
      listing([], [put_away]),
      http.post(`/api/matches/${MATCH.id}/archive`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ outcome: "accepted" });
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithQuery(<HomePage />);
    expect(await screen.findByText("Партий пока нет")).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("archive-toggle"));
    expect(await screen.findByTestId(`match-${MATCH.id}`)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(`archive-${MATCH.id}`));
    await waitFor(() => expect(sent).toEqual([{ archived: false }]));
  });

  it("offers the reset buttons from the list, where the operator notices", async () => {
    // §A.8's two buttons, on the screen that shows a match nobody is
    // sitting in front of. Kills on: a list that can only be read.
    server.use(listing([MATCH]));
    renderWithQuery(<HomePage />);
    expect(await screen.findByRole("button", { name: "Переиграть" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Сбросить полностью" })).toBeInTheDocument();
  });

  it("marks an eliminated player as out", async () => {
    server.use(listing([MATCH]));
    renderWithQuery(<HomePage />);
    expect(await screen.findByTestId("player-Борис")).toHaveAttribute("data-eliminated", "true");
    expect(screen.getByTestId("player-Аня")).toHaveAttribute("data-eliminated", "false");
  });
  it("creates a match with the board and player count that were chosen", async () => {
    // §2.1 allows any width and height; §2.2 any player count from two
    // up. Kills on: a hardcoded board — the operator could run one shape
    // of game and no other.
    const made: unknown[] = [];
    server.use(
      listing([]),
      http.post("/api/matches", async ({ request }) => {
        made.push(await request.json());
        return HttpResponse.json(
          { outcome: "accepted", match_id: MATCH.id, stage_token: "tok" },
          { status: 201 },
        );
      }),
    );
    renderWithQuery(<HomePage />);
    await userEvent.clear(await screen.findByLabelText("Ширина"));
    await userEvent.type(screen.getByLabelText("Ширина"), "5");
    await userEvent.clear(screen.getByLabelText("Высота"));
    await userEvent.type(screen.getByLabelText("Высота"), "3");
    await userEvent.clear(screen.getByLabelText("Игроков"));
    await userEvent.type(screen.getByLabelText("Игроков"), "4");
    await userEvent.click(screen.getByRole("button", { name: "Новая партия" }));
    await waitFor(() =>
      expect(made).toEqual([
        {
          board: { width: 5, height: 3 },
          player_count: 4,
          settings: { secrets_enabled: true },
        },
      ]),
    );
  });

  it("creates a match without secrets when the box is unticked", async () => {
    const made: unknown[] = [];
    server.use(
      listing([]),
      http.post("/api/matches", async ({ request }) => {
        made.push(await request.json());
        return HttpResponse.json(
          { outcome: "accepted", match_id: MATCH.id, stage_token: "tok" },
          { status: 201 },
        );
      }),
    );
    renderWithQuery(<HomePage />);
    const box = await screen.findByLabelText("Секретные темы");
    expect(box).toBeChecked();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole("button", { name: "Новая партия" }));
    await waitFor(() => expect(made).toHaveLength(1));
    expect(made[0]).toMatchObject({ settings: { secrets_enabled: false } });
  });

  it("will not offer a board side the rules forbid", () => {
    // §2.1: W >= 3 and H >= 3. Today the operator learns this from the
    // server, by refusal.
    server.use(listing([]));
    renderWithQuery(<HomePage />);
    expect(screen.getByLabelText("Ширина")).toHaveAttribute("min", "3");
    expect(screen.getByLabelText("Высота")).toHaveAttribute("min", "3");
  });

  it("will not offer a roster the rules forbid", () => {
    // §1.1: 2-4 players. Same silent-refusal class as the board sides —
    // `validate_board` rejects player_count < 2 or > 4 server-side.
    server.use(listing([]));
    renderWithQuery(<HomePage />);
    expect(screen.getByLabelText("Игроков")).toHaveAttribute("min", "2");
    expect(screen.getByLabelText("Игроков")).toHaveAttribute("max", "4");
  });

  it("names the rule a board breaks before anything is sent", async () => {
    // 5x4 = 20 cells on three players: 20 does not divide by 3, and that
    // is the only one of §2.1's three conditions broken here.
    server.use(listing([]));
    renderWithQuery(<HomePage />);
    await userEvent.clear(screen.getByLabelText("Ширина"));
    await userEvent.type(screen.getByLabelText("Ширина"), "5");
    await userEvent.clear(screen.getByLabelText("Высота"));
    await userEvent.type(screen.getByLabelText("Высота"), "4");
    expect(await screen.findByText(/не делится на 3/i)).toBeInTheDocument();
  });

  it("names the roster rule before the divisibility rule when both break", async () => {
    // 12 cells on five players breaks both §1.1's 2-4 range and §2.1's
    // divisibility — an out-of-range roster would make "12 не делится на
    // 5" read as if 5 were a target worth reaching. The roster arm must
    // run first.
    // Kills on: swapping the cascade order, or dropping the roster arm —
    // either leaves the divisibility message on screen instead.
    server.use(listing([]));
    renderWithQuery(<HomePage />);
    await userEvent.clear(screen.getByLabelText("Игроков"));
    await userEvent.type(screen.getByLabelText("Игроков"), "5");
    expect(await screen.findByText("Игроков — от 2 до 4")).toBeInTheDocument();
    expect(screen.queryByText(/не делится на/i)).not.toBeInTheDocument();
  });
});
