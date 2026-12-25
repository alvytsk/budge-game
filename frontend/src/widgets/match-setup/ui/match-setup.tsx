import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { shortfallOf, useCategories, useReadiness } from "@/features/library";
import { useAddPlayer, useAssignSecret, useDeal, useStart } from "@/features/match-assembly";
import type { HostFrame, OutcomeBody } from "@/shared/api";

// §1.1 allows at most four players; six colours give headroom past that
// limit, chosen for separation on a projector rather than on a monitor.
const COLOURS = ["#e4572e", "#2e86e4", "#3fb950", "#d4a017", "#a371f7", "#e45ea0"];

export interface MatchSetupProps {
  frame: HostFrame;
  matchId: string;
}

export function MatchSetup({ frame, matchId }: MatchSetupProps) {
  const categories = useCategories();
  const cells = frame.board.width * frame.board.height;
  // Readiness reserves one cell per player for a secret. Without secrets
  // nothing is reserved: every cell needs an ordinary theme.
  const readiness = useReadiness(cells, frame.secrets_enabled ? frame.player_count : 0);
  const addPlayer = useAddPlayer();
  const assignSecret = useAssignSecret();
  const deal = useDeal();
  const start = useStart();

  const [name, setName] = useState("");
  const [refusal, setRefusal] = useState<OutcomeBody | null>(null);

  const secrets = categories.data?.filter((row) => row.is_secret && row.is_active) ?? [];
  const missing = readiness.data ? shortfallOf(readiness.data) : [];

  /** What the picker should show for one player, including the awkward case.
   *
   * A category can be made secret-no-more, or deactivated, after it was
   * assigned — the assignment survives in the match, and the option list
   * above no longer contains it. A `<select>` whose value matches no option
   * shows the first one, so the operator would read somebody else's theme.
   * The category is still in `categories`, so it can be named; if even that
   * fails, the id is worse than a title and far better than a wrong title. */
  function optionsFor(assigned: string | null) {
    if (assigned === null || secrets.some((row) => row.id === assigned)) return secrets;
    const known = categories.data?.find((row) => row.id === assigned);
    return [...secrets, { id: assigned, title: known?.title ?? assigned }];
  }

  function note(result: OutcomeBody) {
    setRefusal(result.outcome === "accepted" ? null : result);
  }

  return (
    <section className="flex flex-col gap-8 p-8">
      {readiness.isError ? (
        // §D's whole point is naming a reason instead of a mute screen —
        // a failed request is a reason too, and treating it like a still-
        // loading query (`missing` stays `[]`) would silently put the
        // operator back at the empty picker this task exists to fix.
        <p className="rounded-lg bg-amber-500/15 p-3 text-amber-300">
          Не удалось проверить готовность библиотеки — сервер не ответил.
        </p>
      ) : (
        missing.length > 0 && (
          <p className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-500/15 p-3 text-amber-300">
            <span>{`Библиотеке не хватает: ${missing.join("; ")}.`}</span>
            <Link to="/host/library" className="underline">
              Библиотека
            </Link>
          </p>
        )
      )}

      <div className="flex items-end gap-3">
        <label className="flex flex-col gap-1 text-sm text-stage-muted">
          Имя
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="rounded-lg bg-white/10 px-3 py-2 text-stage-ink"
          />
        </label>
        <button
          type="button"
          onClick={() => {
            const colour = COLOURS[frame.players.length % COLOURS.length] as string;
            void addPlayer
              .mutateAsync({ matchId, player_id: crypto.randomUUID(), name, colour })
              .then(note);
            setName("");
          }}
          className="rounded-lg bg-white/15 px-4 py-2"
        >
          Добавить игрока
        </button>
      </div>

      <ul className="flex flex-col gap-3">
        {frame.players.map((person) => (
          <li key={person.id} className="flex items-center gap-4">
            <span style={{ color: person.colour }} className="w-32 font-display text-xl">
              {person.name}
            </span>
            {frame.secrets_enabled && (
              <label className="flex items-center gap-2 text-sm text-stage-muted">
                {`Секрет ${person.name}`}
                {/* Controlled by the frame, not by the last click: the choice
                    is the server's answer to `assign_secret`, and this used to
                    be a `defaultValue=""` that a reload — or the second
                    operator on the second machine — reset to «—» while the
                    match held four assignments. */}
                <select
                  aria-label={`Секрет ${person.name}`}
                  value={frame.secrets[person.id] ?? ""}
                  onChange={(event) =>
                    void assignSecret
                      .mutateAsync({ matchId, player_id: person.id, category: event.target.value })
                      .then(note)
                  }
                  className="rounded bg-white/10 px-2 py-1 text-stage-ink"
                >
                  <option value="" disabled>
                    —
                  </option>
                  {optionsFor(frame.secrets[person.id] ?? null).map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </li>
        ))}
      </ul>

      {refusal && (
        <p className="rounded-lg bg-amber-500/15 p-3 text-amber-300">
          {refusal.reason ?? refusal.outcome}
          {refusal.message ? ` — ${refusal.message}` : ""}
        </p>
      )}

      <div className="flex gap-3">
        {/* §3.4: the same route, pressed again, IS «перераздать» — so the
            button never goes away, only its label changes. */}
        <button
          type="button"
          onClick={() => void deal.mutateAsync({ matchId }).then(note)}
          className="rounded-lg bg-white/15 px-5 py-3 font-display text-xl uppercase"
        >
          {frame.groups.length > 0 ? "Перераздать" : "Раздать"}
        </button>
        <button
          type="button"
          onClick={() => void start.mutateAsync({ matchId }).then(note)}
          className="rounded-lg bg-emerald-500/25 px-5 py-3 font-display text-xl uppercase"
        >
          Начать
        </button>
      </div>
    </section>
  );
}
