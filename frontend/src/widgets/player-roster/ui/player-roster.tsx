import type { HostFrame } from "@/shared/api";

export interface PlayerRosterProps {
  frame: HostFrame;
}

/** Who is playing, in their colour, in every beat.
 *
 * §9.2 gives each beat its own screen and each screen its own subject —
 * the setup form, the board, the two duellists — so the roster as a whole
 * appears on none of them. Between duels the console is a grid of coloured
 * rectangles labelled with category names and nothing anywhere says whose
 * colour is whose; in judging the operator sees the two names in the duel
 * and not the two who are waiting.
 *
 * It lives in the page's persistent header for the same reason `MatchReset`
 * does: the beat switch is exactly what it must not be inside of.
 */
export function PlayerRoster({ frame }: PlayerRosterProps) {
  // Setup before the first player is added. An empty `<ul>` would still
  // draw its gap in the header's flex row.
  if (frame.players.length === 0) return null;

  return (
    <ul data-testid="roster" className="flex flex-wrap items-center gap-1">
      {frame.players.map((person) => (
        <li
          key={person.id}
          data-testid={`roster-${person.name}`}
          data-current={person.id === frame.current_player}
          data-eliminated={person.eliminated}
          className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm data-[current=true]:bg-white/10 data-[current=true]:ring-1 data-[current=true]:ring-white/40 data-[eliminated=true]:opacity-40"
        >
          {/* The swatch, and not only the coloured name: §1.1's palette is
              picked for separation on a projector, and two of those colours
              on a dark header are legible as text but hard to match against
              a filled rectangle on the board. The square is what the eye
              compares. */}
          <span
            aria-hidden="true"
            style={{ background: person.colour }}
            className="h-3 w-3 shrink-0 rounded-sm"
          />
          <span
            style={{ color: person.colour }}
            className="data-[eliminated=true]:line-through"
            data-eliminated={person.eliminated}
          >
            {person.name}
          </span>
        </li>
      ))}
    </ul>
  );
}
