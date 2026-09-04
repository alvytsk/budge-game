from collections import deque
from dataclasses import dataclass
from typing import NamedTuple

from budge.domain.errors import Rejected, RejectionReason

MAX_CELLS = 36
MIN_SIDE = 3


class Cell(NamedTuple):
    col: int
    row: int


@dataclass(frozen=True, slots=True)
class BoardSize:
    width: int
    height: int

    @property
    def cell_count(self) -> int:
        return self.width * self.height

    def cells(self) -> tuple[Cell, ...]:
        return tuple(
            Cell(col, row) for row in range(self.height) for col in range(self.width)
        )

    def contains(self, cell: Cell) -> bool:
        return 0 <= cell.col < self.width and 0 <= cell.row < self.height


_OFFSETS = ((1, 0), (-1, 0), (0, 1), (0, -1))


def orthogonal_neighbours(cell: Cell, board: BoardSize) -> tuple[Cell, ...]:
    candidates = (Cell(cell.col + dc, cell.row + dr) for dc, dr in _OFFSETS)
    return tuple(c for c in candidates if board.contains(c))


def groups_are_adjacent(
    left: frozenset[Cell], right: frozenset[Cell], board: BoardSize
) -> bool:
    return any(
        neighbour in right for cell in left for neighbour in orthogonal_neighbours(cell, board)
    )


def is_connected(cells: frozenset[Cell]) -> bool:
    if len(cells) <= 1:
        return True
    start = next(iter(cells))
    seen = {start}
    queue = deque([start])
    while queue:
        cell = queue.popleft()
        for dc, dr in _OFFSETS:
            neighbour = Cell(cell.col + dc, cell.row + dr)
            if neighbour in cells and neighbour not in seen:
                seen.add(neighbour)
                queue.append(neighbour)
    return len(seen) == len(cells)


def contested_splits(
    board: BoardSize, shares: int
) -> tuple[tuple[tuple[Cell, ...], ...], ...]:
    """Every way to cut `board` into `shares` equal parts in which no cell
    touches another cell of its own part (§3.4).

    A player whose two cells sit side by side has spent an attack surface on
    itself: the shared edge can never be a duel. Handing every player a part
    that only ever borders enemies puts the whole board in play from move
    one, which is what the opening is for.

    The parts are the diagonal stripes of `(col_step * col + row_step * row)
    % shares`. Both steps stay inside `1 .. shares - 1`, so a step is never a
    multiple of `shares`: an orthogonal neighbour shifts the sum by exactly
    one step and therefore always lands in a different part. Even parts are
    not free, though -- a 6x6 board striped by `(col + row) % 4` runs 10/9/9/8
    -- so each candidate is counted and the lopsided ones are dropped.

    Distinct stripings are returned in full rather than one canonical
    striping, because re-dealing is the host's shuffle button and a caller
    that draws among them makes that button move something. Stripings that
    differ only in which part is named first are the same cut of the board
    and are collapsed to one.
    """
    if shares < 2:
        return ()
    per_share, remainder = divmod(board.cell_count, shares)
    if remainder:
        return ()
    splits: list[tuple[tuple[Cell, ...], ...]] = []
    seen: set[frozenset[frozenset[Cell]]] = set()
    for col_step in range(1, shares):
        for row_step in range(1, shares):
            parts: list[list[Cell]] = [[] for _ in range(shares)]
            for cell in board.cells():
                parts[(col_step * cell.col + row_step * cell.row) % shares].append(cell)
            if any(len(part) != per_share for part in parts):
                continue
            identity = frozenset(frozenset(part) for part in parts)
            if identity in seen:
                continue
            seen.add(identity)
            splits.append(tuple(tuple(part) for part in parts))
    return tuple(splits)


def validate_board(board: BoardSize, player_count: int) -> None:
    if board.width < MIN_SIDE or board.height < MIN_SIDE:
        raise Rejected(RejectionReason.BOARD_INVALID)
    if board.cell_count > MAX_CELLS:
        raise Rejected(RejectionReason.BOARD_INVALID)
    if player_count < 2 or player_count > 4:
        raise Rejected(RejectionReason.PLAYER_COUNT_INVALID)
    if board.cell_count % player_count != 0:
        raise Rejected(RejectionReason.BOARD_NOT_DIVISIBLE)
