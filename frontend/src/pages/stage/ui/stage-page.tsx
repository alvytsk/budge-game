import { useRef } from "react";
import { type Beat, beatOf } from "@/entities/match";
import type { CellFrame, SocketFactory, StageFrame } from "@/shared/api";
import { useAnimationFrame } from "@/shared/lib/use-animation-frame";
import { useMediaPrefetch } from "@/shared/lib/use-media-prefetch";
import { useServerClock } from "@/shared/lib/use-server-clock";
import { useStageFrame } from "@/shared/lib/use-stage-frame";
import { Board } from "@/widgets/board";
import { DuelView } from "@/widgets/duel";
import { EndgameOverlay, PauseOverlay } from "@/widgets/overlay";
import { TurnBar } from "@/widgets/turn-bar";

export interface StagePageProps {
  token: string;
  socketFactory?: SocketFactory;
}

/** The board with the turn bar over it. The bar takes its height off the
 * board rather than lying on top of it: a group under an overlay is a
 * group the hall cannot read, and the board scales to whatever is left. */
function BoardScreen({
  frame,
  highlight = [],
  arriving = [],
}: {
  frame: StageFrame;
  highlight?: string[];
  arriving?: CellFrame[];
}) {
  return (
    <div className="flex h-full w-full flex-col gap-4 pb-6">
      <TurnBar frame={frame} />
      <div className="min-h-0 flex-1">
        <Board frame={frame} highlight={highlight} arriving={arriving} />
      </div>
    </div>
  );
}

function BeatView({ frame, beat, now }: { frame: StageFrame; beat: Beat; now: () => number }) {
  switch (beat.kind) {
    case "endgame":
      return <EndgameOverlay frame={frame} winner={beat.winner} />;
    case "duel":
      return frame.duel === null ? null : <DuelView frame={frame} duel={frame.duel} now={now} />;
    case "declared":
      return <BoardScreen frame={frame} highlight={beat.groups} />;
    case "capture":
      return <BoardScreen frame={frame} arriving={beat.resolution.absorbed_cells} />;
    case "idle":
      return <BoardScreen frame={frame} />;
  }
}

export function StagePage({ token, socketFactory }: StagePageProps) {
  const { frame, connected } = useStageFrame(token, socketFactory);
  const now = useServerClock(frame?.server_now ?? null);

  // When the frame changed, and by the *server's* clock — so the capture
  // window (R4) measures the same interval the server would.
  const arrivedAt = useRef(0);
  const seenSeq = useRef<number | null>(null);
  if (frame !== null && frame.seq !== seenSeq.current) {
    seenSeq.current = frame.seq;
    arrivedAt.current = now();
  }

  const duel = frame === null ? null : frame.duel;
  const running = duel !== null && !duel.timing.paused;
  const capturing = frame !== null && frame.resolution !== null && duel === null;
  // The rAF loop runs while a clock is ticking or a capture is animating,
  // and stops otherwise — an idle board must not repaint sixty times a
  // second for hours (§9.1's between-duel state is the common one).
  useAnimationFrame(running || capturing);

  // `image_order` carries `null` for a picture the library could not
  // resolve — a hole kept in place so `index` still lines up. There is
  // nothing to warm for one, so it never reaches the prefetcher.
  useMediaPrefetch(duel?.phase === "declared" ? duel.image_order.filter((d) => d !== null) : []);

  if (frame === null) {
    return (
      <main className="flex h-full items-center justify-center font-display text-4xl uppercase text-stage-muted">
        Подключение
      </main>
    );
  }

  const beat = beatOf(frame, now() - arrivedAt.current);
  const paused = duel?.timing.paused === true;

  return (
    <main className="relative h-full w-full" data-beat={beat.kind} data-connected={connected}>
      <BeatView frame={frame} beat={beat} now={now} />
      {paused && <PauseOverlay />}
    </main>
  );
}
