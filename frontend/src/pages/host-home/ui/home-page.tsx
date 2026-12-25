import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useArchiveMatch, useCreateMatch } from "@/features/match-assembly";
import type { MatchSummaryBody } from "@/shared/api";
import { plural } from "@/shared/lib/plural";
import { MatchReset } from "@/widgets/match-reset";

// The domain's own words, in the operator's language. `status` is the
// wire value and stays on the row as `data-status`, so a screen that
// renames a state cannot quietly rename the contract with it.
const STATUS: Record<string, string> = {
  setup: "сборка",
  running: "идёт",
  finished: "завершена",
};

const WHEN = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** How long the match was alive: creation to its last recorded event.
 *
 * Not «сколько шла игра» — a match paused for lunch counts the lunch, and
 * nothing in the log distinguishes the two. It answers the question the
 * list is actually asked, which is whether a row is an edition that ran or
 * a board somebody opened and walked away from. `null` when the answer
 * would be «меньше минуты», which is every abandoned match. */
function span(created: string, last: string | null): string | null {
  if (last === null) return null;
  const minutes = Math.round((Date.parse(last) - Date.parse(created)) / 60_000);
  if (minutes < 1) return null;
  if (minutes < 60) return `${minutes} ${plural(minutes, "минута", "минуты", "минут")}`;
  const hours = Math.floor(minutes / 60);
  return `${hours} ${plural(hours, "час", "часа", "часов")} ${minutes % 60} мин`;
}

function MatchRow({ match }: { match: MatchSummaryBody }) {
  const archive = useArchiveMatch();
  const winner = match.players.find((person) => person.id === match.winner_id) ?? null;
  const alive = span(match.created_at, match.last_event_at);

  return (
    <li
      data-testid={`match-${match.id}`}
      data-status={match.status}
      className="flex items-center justify-between gap-4 rounded-xl bg-white/5 p-4"
    >
      <Link
        to="/host/match/$matchId"
        params={{ matchId: match.id }}
        className="flex min-w-0 flex-col gap-1"
      >
        <span className="flex flex-wrap items-baseline gap-3">
          <span className="font-display uppercase">{STATUS[match.status] ?? match.status}</span>
          <span className="text-stage-muted text-sm">
            {`${match.board.width}×${match.board.height}`}
          </span>
          <span className="text-stage-muted text-sm">
            {`${match.player_count} ${plural(match.player_count, "игрок", "игрока", "игроков")}`}
          </span>
          <span data-testid={`duels-${match.id}`} className="text-stage-muted text-sm">
            {`${match.duels} ${plural(match.duels, "дуэль", "дуэли", "дуэлей")}`}
          </span>
        </span>
        <span className="flex flex-wrap gap-3">
          {match.players.map((person) => (
            <span
              key={person.id}
              data-testid={`player-${person.name}`}
              data-eliminated={person.eliminated}
              style={{ color: person.colour }}
              className="data-[eliminated=true]:line-through data-[eliminated=true]:opacity-50"
            >
              {person.name}
            </span>
          ))}
        </span>
        <span className="flex flex-wrap gap-3 text-sm text-stage-muted">
          <span>{`создана ${WHEN.format(new Date(match.created_at))}`}</span>
          {alive !== null && (
            <span data-testid={`span-${match.id}`} title="от создания до последнего события">
              {alive}
            </span>
          )}
          {winner !== null && (
            <span data-testid={`winner-${match.id}`}>
              {"победитель "}
              <span style={{ color: winner.colour }}>{winner.name}</span>
            </span>
          )}
        </span>
      </Link>
      <div className="flex shrink-0 items-center gap-2">
        {/* The same two buttons the console carries (§A.8), where the
            operator is when they notice a match should not be in this
            state — and one row up from the archive button, which is the
            one that is not a command at all. */}
        {!match.archived && <MatchReset matchId={match.id} />}
        <button
          type="button"
          data-testid={`archive-${match.id}`}
          onClick={() => {
            if (match.archived) {
              void archive.mutateAsync({ matchId: match.id, archived: false });
              return;
            }
            // Softer than a delete and still worth a question: the row
            // leaves the screen, and an operator who did not mean it has
            // to know where it went.
            if (!window.confirm("Убрать партию в архив? Её можно будет вернуть.")) return;
            void archive.mutateAsync({ matchId: match.id, archived: true });
          }}
          className="rounded-lg bg-white/10 px-3 py-2 text-sm"
        >
          {match.archived ? "Вернуть" : "В архив"}
        </button>
      </div>
    </li>
  );
}

export function HomePage() {
  const create = useCreateMatch();
  const [width, setWidth] = useState(4);
  const [height, setHeight] = useState(3);
  const [players, setPlayers] = useState(3);
  const [secrets, setSecrets] = useState(true);
  // The archive is the same list with the other half of the rows in it.
  // A single list with a marker per row would make putting a match away
  // look as though nothing had happened.
  const [archived, setArchived] = useState(false);
  // §2.1: a board's sides are at least 3, its cell count is at most 36,
  // and its cells must divide evenly across the players. §1.1: 2-4
  // players. The button is never disabled — ruling 4 leaves the check to
  // `MatchLifecycle.create` — but the operator gets to see which rule the
  // current shape breaks before pressing it, rather than learning it from
  // a refusal. The roster check runs before the divisibility check: an
  // out-of-range roster would make "N does not divide evenly" read as if
  // N were a target worth hitting.
  const cells = width * height;
  const broken =
    width < 3 || height < 3
      ? "Сторона поля — не меньше 3"
      : cells > 36
        ? `Клеток ${cells}, а больше 36 быть не может`
        : players < 2 || players > 4
          ? "Игроков — от 2 до 4"
          : cells % players !== 0
            ? `${cells} не делится на ${players} игроков нацело`
            : null;
  const matches = useQuery({
    queryKey: ["matches", archived],
    queryFn: async (): Promise<MatchSummaryBody[]> => {
      const response = await fetch(`/api/matches?archived=${archived}`);
      if (!response.ok) throw new Error(`matches: ${response.status}`);
      return await response.json();
    },
  });

  return (
    <section className="flex flex-col gap-6 p-8">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-3xl uppercase">{archived ? "Архив" : "Партии"}</h2>
        <div className="flex items-center gap-4">
          <button
            type="button"
            data-testid="archive-toggle"
            onClick={() => setArchived((shown) => !shown)}
            className="text-stage-muted underline"
          >
            {archived ? "Партии" : "Архив"}
          </button>
          <Link to="/host/library" className="text-stage-muted underline">
            Библиотека
          </Link>
        </div>
      </div>
      {!archived && (
        <div className="flex items-end gap-3 rounded-xl bg-white/5 p-4">
          {
            // §2.1's minimum side of 3 applies to the board; §1.1's 2-4
            // applies to the roster — two different rules, two different
            // ranges.
            (
              [
                ["Ширина", width, setWidth, 3, undefined],
                ["Высота", height, setHeight, 3, undefined],
                ["Игроков", players, setPlayers, 2, 4],
              ] as const
            ).map(([label, value, set, min, max]) => (
              <label key={label} className="flex flex-col gap-1 text-sm text-stage-muted">
                {label}
                <input
                  type="number"
                  min={min}
                  max={max}
                  value={value}
                  onChange={(event) => set(Number(event.target.value))}
                  className="w-20 rounded-lg bg-white/10 px-3 py-2 text-stage-ink"
                />
              </label>
            ))
          }
          <label className="flex items-center gap-2 py-2 text-sm text-stage-muted">
            <input
              type="checkbox"
              checked={secrets}
              onChange={(event) => setSecrets(event.target.checked)}
            />
            Секретные темы
          </label>
          {broken && <p className="text-amber-300 text-sm">{broken}</p>}
          <button
            type="button"
            onClick={() =>
              void create.mutateAsync({
                board: { width, height },
                player_count: players,
                settings: { secrets_enabled: secrets },
              })
            }
            className="rounded-lg bg-white/15 px-4 py-2"
          >
            Новая партия
          </button>
        </div>
      )}
      {matches.data?.length === 0 && (
        <p className="text-stage-muted">{archived ? "Архив пуст" : "Партий пока нет"}</p>
      )}
      <ul className="flex flex-col gap-3">
        {matches.data?.map((match) => (
          <MatchRow key={match.id} match={match} />
        ))}
      </ul>
    </section>
  );
}
