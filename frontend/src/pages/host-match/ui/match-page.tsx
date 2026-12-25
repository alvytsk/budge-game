import { useQuery } from "@tanstack/react-query";
import { hostBeatOf } from "@/entities/match";
import { useHostMatch } from "@/features/host-commands";
import type { HostFrame, HostSocketFactory, SnapshotBody } from "@/shared/api";
import { useAnimationFrame } from "@/shared/lib/use-animation-frame";
import { useServerClock } from "@/shared/lib/use-server-clock";
import { HostBoard } from "@/widgets/host-board";
import { JudgingPanel } from "@/widgets/judging";
import { MatchReset } from "@/widgets/match-reset";
import { MatchSetup } from "@/widgets/match-setup";
import { PlayerRoster } from "@/widgets/player-roster";

export interface MatchPageProps {
  matchId: string;
  socketFactory?: HostSocketFactory;
}

/** The projector's address, as its own text rather than behind a label.
 *
 * The machine that needs it is usually not this one, so the operator
 * copies it across — and a link reading «Экран сцены» is one you have to
 * open before you can find out what it points at. It shares the header
 * with the roster and the reset buttons, so a 43-character token does get
 * clipped; `title` keeps the whole thing one hover away, and copying the
 * link still yields it in full. */
function StageLink({ token }: { token: string }) {
  const url = `${window.location.origin}/stage/${token}`;
  return (
    <a
      data-testid="stage-link"
      href={url}
      title={url}
      target="_blank"
      rel="noreferrer"
      className="truncate font-mono text-sm text-stage-muted underline"
    >
      {url}
    </a>
  );
}

/** §9.2 ends at judging, so the console's last screen said «Игра окончена»
 * and stopped — the operator learnt who had won by looking at the stage.
 * `winner` is in the frame; it costs nothing to answer here too.
 *
 * A finished match with no winner is a real state (`winner: UUID | null`),
 * and it renders as the bare heading rather than as a blank name. */
function EndgameNote({ frame }: { frame: HostFrame }) {
  const winner = frame.players.find((person) => person.id === frame.winner) ?? null;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8">
      <p className="font-display text-4xl text-stage-muted uppercase">Игра окончена</p>
      {winner !== null && (
        <p
          data-testid="winner"
          style={{ color: winner.colour }}
          className="font-display text-7xl uppercase"
        >
          {winner.name}
        </p>
      )}
    </div>
  );
}

export function MatchPage({ matchId, socketFactory }: MatchPageProps) {
  // H6: the snapshot is fetched only for the stage token, which the socket
  // never carries. Match state comes from the socket and nowhere else.
  const snapshot = useQuery({
    queryKey: ["match-snapshot", matchId],
    queryFn: async (): Promise<SnapshotBody> => {
      const response = await fetch(`/api/matches/${matchId}`);
      if (!response.ok) throw new Error(`snapshot: ${response.status}`);
      return await response.json();
    },
    staleTime: Number.POSITIVE_INFINITY,
  });

  const { frame, refusal, send } = useHostMatch(matchId, socketFactory);
  const now = useServerClock(frame?.server_now ?? null);
  const duel = frame === null ? null : frame.duel;
  useAnimationFrame(duel !== null && !duel.timing.paused);

  if (frame === null) return <p className="p-8 text-stage-muted">Подключение</p>;

  const beat = hostBeatOf(frame);
  const stageToken = snapshot.data?.stage_token ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col" data-beat={beat}>
      {refusal && (
        <p className="bg-amber-500/15 px-6 py-2 text-amber-300">
          {refusal.reason ?? refusal.outcome}
          {refusal.message ? ` — ${refusal.message}` : ""}
        </p>
      )}
      {/* Outside the beat switch, and that is the whole point of both
          things in it. The stage address used to live on the setup screen
          alone, so it left the console the moment the match started — and
          the roster appeared on no screen at all. `MatchReset` was already
          here for the same reason (§A.8). */}
      <div className="flex items-center justify-between gap-6 border-white/10 border-b px-6 py-2">
        {stageToken === null ? <span /> : <StageLink token={stageToken} />}
        <PlayerRoster frame={frame} />
        <MatchReset matchId={matchId} />
      </div>
      <div className="min-h-0 flex-1">
        {beat === "setup" && <MatchSetup frame={frame} matchId={matchId} />}
        {beat === "board" && (
          <HostBoard
            frame={frame}
            onDeclare={(attacking, defending) =>
              send({
                type: "declare_attack",
                attacking_group: attacking,
                defending_group: defending,
              })
            }
          />
        )}
        {beat === "judging" && duel !== null && (
          <JudgingPanel frame={frame} duel={duel} now={now} send={send} />
        )}
        {beat === "over" && <EndgameNote frame={frame} />}
      </div>
    </div>
  );
}
