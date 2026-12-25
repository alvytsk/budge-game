import { colourOf, inkOn } from "@/entities/match";
import type { StageFrame } from "@/shared/api";
import { cn } from "@/shared/lib/cn";

export interface TurnBarProps {
  frame: StageFrame;
}

/** Whose turn it is, on the screen the room is looking at.
 *
 * §9.1 gives the stage the board and the two duellists, and the console
 * keeps the roster — so between duels the hall saw a grid of coloured
 * rectangles and had no way to tell whose move was being waited on. The
 * host knew; nobody else did. This is `PlayerRoster`'s argument at
 * projector scale: the swatch is what the eye matches against a filled
 * group, and the lit chip is what says «сейчас он».
 *
 * The board beats only (§9.1 beats 1 and 3, and the idle board between
 * them). Beat 2 is «поле уходит, картинка занимает экран», and the two
 * clocks already name the pair answering — a third name over the picture
 * would be a second subject on a screen that is meant to have one.
 */
export function TurnBar({ frame }: TurnBarProps) {
  // Setup, before anyone has been added. An empty row would still draw
  // its padding and take height off the board.
  if (frame.players.length === 0) return null;
  // Nobody is up between the deal and «Начать», and nobody is up once the
  // match is won. Dimming the whole row in those beats would read as a
  // fault rather than as an absence, so emphasis is relative: it appears
  // only when there is someone to emphasise.
  const someoneIsUp = frame.current_player !== null;

  return (
    <ul data-testid="turn-bar" className="flex shrink-0 flex-wrap justify-center gap-4 px-8 pt-6">
      {frame.players.map((person) => {
        const current = person.id === frame.current_player;
        const colour = colourOf(frame, person.id);
        return (
          <li
            key={person.id}
            data-testid={`turn-${person.id}`}
            data-current={current}
            data-eliminated={person.eliminated}
            className={cn(
              "flex items-center gap-4 rounded-2xl px-6 py-2",
              (someoneIsUp && !current) || person.eliminated ? "opacity-40" : "opacity-100",
            )}
            style={current ? { background: colour, color: inkOn(colour) } : { color: colour }}
          >
            {!current && (
              <span
                aria-hidden="true"
                style={{ background: colour }}
                className="h-5 w-5 shrink-0 rounded-sm"
              />
            )}
            <span
              className={cn(
                "font-display text-4xl uppercase leading-none",
                person.eliminated && "line-through",
              )}
            >
              {person.name}
            </span>
            {current && <span className="font-sans text-xl uppercase tracking-[0.3em]">ходит</span>}
          </li>
        );
      })}
    </ul>
  );
}
