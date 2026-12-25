"""Everything between a route and the runtime, and nothing else.

Ruling 5 splits the transports but not the path: `CreateMatch` arrives over
REST and `JudgeCorrect` over a socket, and both end up here. That is what
makes the outcome mapping in `outcomes.py` a single behaviour rather than
one per transport.

`api/` never opens a transaction to write. `MatchLifecycle.create` is the
one apparent exception and is not one: genesis is the single append with
nothing to be optimistic about — `TransactionContext.append` guards on a
`matches` row that does not exist yet — so plan 2 gave it its own
repository method, and this calls that.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from budge.api.content import CachingContentDirectory
from budge.db.errors import MatchNotFound
from budge.db.codec.registry import WIRE_NAMES
from budge.db.models import Match, MatchEventRow, MatchPlayer
from budge.domain.actions import Command, CreateMatch
from budge.domain.board import BoardSize
from budge.domain.context import DecisionContext
from budge.domain.decide import decide
from budge.domain.errors import Rejected as DomainRejected
from budge.domain.events import DuelResolved, MatchCreated
from budge.domain.genesis import create_initial_state
from budge.domain.ids import MatchId
from budge.domain.settings import MatchSettings
from budge.domain.state import MatchState
from budge.runtime.errors import MatchAlreadyRunning
from budge.runtime.manager import MatchManager
from budge.runtime.origins import Accepted, CommandOutcome, Rejected
from budge.services.ports import Clock, ContentDirectory, MatchRepositoryPort

logger = logging.getLogger(__name__)

# The wire name, from the registry rather than retyped: plan 2 made these
# strings the stored contract, and a literal here would be a second copy
# that a rename would leave silently counting nothing.
_DUEL_RESOLVED = WIRE_NAMES[DuelResolved]


@dataclass(frozen=True, slots=True)
class MatchSummary:
    """One row of §5.2's read model, as `GET /api/matches` returns it.

    §5.2 names «идентификатор, статус, игроки, время создания, победитель».
    The three beyond that list — the board, the roster size and the pair of
    times — are what turns a row of statuses into something an operator can
    tell two matches apart by, which is the whole reason the screen exists.
    """

    id: MatchId
    status: str
    winner_id: str | None
    last_seq: int
    players: tuple[tuple[str, str, str, bool], ...]
    board: tuple[int, int]
    player_count: int
    created_at: datetime
    # The last event this match ever recorded, and how many duels it has
    # resolved. Both come from one grouped query over `match_events` rather
    # than from a column, because a column would have to be maintained on
    # every judgement for a screen nobody is looking at during a duel.
    #
    # `None` for a match whose only event is its genesis — there is no
    # activity to report, and `created_at` already says when that was.
    last_event_at: datetime | None
    duels: int
    archived: bool


class MatchLifecycle:
    """The two things that are not `manager.submit`: creating a match, and
    making sure one is live before a command is sent to it."""

    def __init__(
        self,
        repository: MatchRepositoryPort,
        manager: MatchManager,
        clock: Clock,
        sessions: async_sessionmaker[AsyncSession],
    ) -> None:
        self._repository = repository
        self._manager = manager
        self._clock = clock
        self._sessions = sessions
        self._start_lock = asyncio.Lock()

    async def create(
        self, board: BoardSize, settings: MatchSettings, player_count: int
    ) -> tuple[MatchId, CommandOutcome]:
        """Decide genesis, then write it — in that order, always.

        Ruling 4: the API re-validates nothing. An invalid board raises
        `Rejected` out of `decide` and this returns it *before* the
        repository is touched, so a refused creation leaves no row and no
        event behind.
        """
        match_id = MatchId(uuid4())
        state = create_initial_state(match_id, board, settings)
        command = CreateMatch(board=board, settings=settings, player_count=player_count)
        try:
            events = decide(state, command, DecisionContext(now=self._clock.now()))
        except DomainRejected as rejected:
            return match_id, Rejected(rejected.reason)

        genesis = events[0]
        assert isinstance(genesis, MatchCreated), "decide(CreateMatch) emits MatchCreated first"
        await self._repository.create(match_id, genesis, operation_id=str(uuid4()))
        return match_id, Accepted(events)

    async def ensure_live(self, match_id: MatchId) -> None:
        """Start `match_id`'s runtime unless it is already running.

        `MatchAlreadyRunning` is swallowed rather than raised: two sockets
        opening at once — the operator's console and the stage screen, which
        is exactly how a show begins — is normal, and turning the second one
        into a 500 would make the ordinary case an error. The manager's own
        lock makes the recovery itself happen once; the lock here keeps this
        method from *starting* two recoveries that then race to be the one
        that raises.
        """
        if self._manager.runtime_for(match_id) is not None:
            return
        async with self._start_lock:
            if self._manager.runtime_for(match_id) is not None:
                return
            try:
                await self._manager.start(match_id)
            except MatchAlreadyRunning:  # pragma: no cover - the guards above cover it
                logger.debug("%s was started concurrently; using the running one", match_id)

    async def state_of(self, match_id: MatchId) -> MatchState:
        """The live state, recovering the match first if it is not running.

        Read off the runtime rather than folded here: the runtime's copy is
        the one every command is decided against, and a snapshot folded
        separately could disagree with it across a command in flight.
        """
        await self.ensure_live(match_id)
        runtime = self._manager.runtime_for(match_id)
        if runtime is None:  # pragma: no cover - ensure_live either starts it or raises
            raise MatchNotFound(match_id)
        return runtime.state

    async def summaries(self, *, archived: bool = False) -> tuple[MatchSummary, ...]:
        """Ruling 14: §5.2's projection tables, finally read by something.

        A list endpoint that folded every log instead would make the read
        model dead code with tests — and would read every event of every
        match ever played to render one admin screen.

        The activity figures are the one thing not in the read model, and
        they are an aggregate, not a fold: three numbers per match, grouped
        in the database, with no event ever decoded. That is a different
        cost from replaying a log, and it buys the row the only two facts
        that say whether a match was actually played or created and
        abandoned.

        `archived` selects which half of the list to return, never both:
        the archive is a place things are put away to, and a list that
        mixed them would make putting one away look like it had failed.
        """
        async with self._sessions() as session:
            matches = (
                (
                    await session.execute(
                        select(Match)
                        .where(
                            Match.archived_at.is_not(None)
                            if archived
                            else Match.archived_at.is_(None)
                        )
                        .order_by(Match.created_at.desc())
                    )
                )
                .scalars()
                .all()
            )
            players = (
                (await session.execute(select(MatchPlayer))).scalars().all()
            )
            activity = (
                await session.execute(
                    select(
                        MatchEventRow.match_id,
                        func.max(MatchEventRow.occurred_at),
                        func.count().filter(MatchEventRow.type == _DUEL_RESOLVED),
                    ).group_by(MatchEventRow.match_id)
                )
            ).all()
        by_match: dict[MatchId, list[tuple[str, str, str, bool]]] = {}
        for player in players:
            by_match.setdefault(MatchId(player.match_id), []).append(
                (str(player.player_id), player.name, player.colour, player.eliminated)
            )
        seen: dict[MatchId, tuple[datetime | None, int]] = {
            MatchId(match_id): (last_at, duels) for match_id, last_at, duels in activity
        }
        return tuple(
            MatchSummary(
                id=MatchId(match.id),
                status=match.status,
                winner_id=str(match.winner_id) if match.winner_id is not None else None,
                last_seq=match.last_seq,
                players=tuple(by_match.get(MatchId(match.id), ())),
                board=(match.board_width, match.board_height),
                player_count=match.player_count,
                created_at=match.created_at,
                last_event_at=seen.get(MatchId(match.id), (None, 0))[0],
                duels=seen.get(MatchId(match.id), (None, 0))[1],
                archived=match.archived_at is not None,
            )
            for match in matches
        )

    async def set_archived(self, match_id: MatchId, *, archived: bool) -> None:
        """Put a match away, or take it back out. §5.3's «удаляется только
        мягко» is the library's rule, and the reason is the same one here:
        the log is the record of an edition that was actually played, and a
        misclick on the list should not be able to end it.

        Not a command, so not the gateway: no event implies this, `decide`
        has no opinion about it, and a live match goes on running while it
        is archived — the row is hidden from one screen, nothing more.
        """
        async with self._sessions() as session, session.begin():
            row = await session.get(Match, match_id)
            if row is None:
                raise MatchNotFound(match_id)
            row.archived_at = self._clock.now() if archived else None


class CommandGateway:
    """The one door every command goes through, whatever transport it came
    in on."""

    def __init__(self, lifecycle: MatchLifecycle, manager: MatchManager) -> None:
        self._lifecycle = lifecycle
        self._manager = manager

    async def submit(self, match_id: MatchId, command: Command) -> CommandOutcome:
        """Hand the command to the match's queue and return what the loop
        decided — verbatim, never a summary of it.

        `ensure_live` first: `MatchManager.submit` raises `KeyError` for a
        match nobody has started, and "first touch starts the runtime" is
        the manager's documented contract for its caller, which is this.
        """
        await self._lifecycle.ensure_live(match_id)
        return await self._manager.submit(match_id, command)


@dataclass(frozen=True, slots=True)
class ReadOnlyMatches:
    """Everything a read-only surface may reach, and nothing else.

    This exists so ruling 12 can be true of *values* as well as of imports.
    A stage socket handed the full `Services` would have `.gateway` in
    scope — one attribute away from submitting a command — and «отправить
    команду он не может конструктивно» would be back to being a promise
    rather than a property.

    `state_of` is held as a bound callable rather than by keeping a
    `MatchLifecycle`: that class also knows how to `create`, and a
    read-only view onto an object that can write is not one.

    "Read-only" is about *commands*, not about the log. `state_of` recovers
    a match that is not running, and §4.4 makes recovery of a match caught
    mid-duel write one `DuelPaused` — so a stage screen connecting first,
    before the console, can be what causes that write. That is correct and
    deliberate: recovery belongs to whoever touches the match first, and
    the alternative is a screen that shows a duel the server has not
    actually resumed keeping time for.
    """

    state_of: Callable[[MatchId], Awaitable[MatchState]]
    directory: ContentDirectory
    clock: Clock


@dataclass(frozen=True, slots=True)
class Services:
    """What `build_app` puts on `app.state` and every route reads back."""

    lifecycle: MatchLifecycle
    gateway: CommandGateway
    manager: MatchManager
    directory: CachingContentDirectory
    clock: Clock

    def read_only(self) -> ReadOnlyMatches:
        return ReadOnlyMatches(
            state_of=self.lifecycle.state_of, directory=self.directory, clock=self.clock
        )
