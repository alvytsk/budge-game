import pytest

from budge.domain.board import (
    MAX_CELLS,
    MIN_SIDE,
    BoardSize,
    Cell,
    contested_splits,
    groups_are_adjacent,
    is_connected,
    orthogonal_neighbours,
    validate_board,
)
from budge.domain.errors import Rejected, RejectionReason


def test_board_enumerates_every_cell() -> None:
    board = BoardSize(width=4, height=6)
    cells = board.cells()
    assert len(cells) == 24
    assert len(set(cells)) == 24
    assert Cell(0, 0) in cells
    assert Cell(3, 5) in cells
    assert not board.contains(Cell(4, 0))
    assert not board.contains(Cell(-1, 0))


def test_corner_cell_has_two_neighbours() -> None:
    board = BoardSize(width=4, height=6)
    assert set(orthogonal_neighbours(Cell(0, 0), board)) == {Cell(1, 0), Cell(0, 1)}


def test_interior_cell_has_four_neighbours_and_no_diagonals() -> None:
    board = BoardSize(width=4, height=6)
    neighbours = set(orthogonal_neighbours(Cell(1, 1), board))
    assert neighbours == {Cell(0, 1), Cell(2, 1), Cell(1, 0), Cell(1, 2)}
    assert Cell(0, 0) not in neighbours


def test_groups_touching_orthogonally_are_adjacent() -> None:
    board = BoardSize(width=4, height=6)
    assert groups_are_adjacent(frozenset({Cell(0, 0)}), frozenset({Cell(1, 0)}), board)


def test_groups_touching_only_diagonally_are_not_adjacent() -> None:
    board = BoardSize(width=4, height=6)
    assert not groups_are_adjacent(frozenset({Cell(0, 0)}), frozenset({Cell(1, 1)}), board)


def test_connectivity() -> None:
    assert is_connected(frozenset({Cell(0, 0), Cell(1, 0), Cell(1, 1)}))
    assert not is_connected(frozenset({Cell(0, 0), Cell(2, 0)}))
    assert is_connected(frozenset({Cell(0, 0)}))
    assert is_connected(frozenset())


@pytest.mark.parametrize(
    ("width", "height", "players", "reason"),
    [
        (2, 6, 2, RejectionReason.BOARD_INVALID),
        (6, 2, 2, RejectionReason.BOARD_INVALID),
        (6, 7, 2, RejectionReason.BOARD_INVALID),
        (3, 4, 5, RejectionReason.PLAYER_COUNT_INVALID),
        (3, 4, 0, RejectionReason.PLAYER_COUNT_INVALID),
        (3, 5, 2, RejectionReason.BOARD_NOT_DIVISIBLE),
    ],
)
def test_invalid_boards_are_rejected(
    width: int, height: int, players: int, reason: RejectionReason
) -> None:
    with pytest.raises(Rejected) as excinfo:
        validate_board(BoardSize(width=width, height=height), players)
    assert excinfo.value.reason is reason


@pytest.mark.parametrize(
    ("width", "height", "players"), [(3, 4, 2), (3, 6, 3), (4, 6, 4), (6, 6, 4)]
)
def test_default_boards_are_valid(width: int, height: int, players: int) -> None:
    validate_board(BoardSize(width=width, height=height), players)


def _legal_boards() -> list[tuple[BoardSize, int]]:
    """Every board/roster pair `validate_board` accepts."""
    pairs = []
    for width in range(MIN_SIDE, MAX_CELLS // MIN_SIDE + 1):
        for height in range(MIN_SIDE, MAX_CELLS // MIN_SIDE + 1):
            board = BoardSize(width=width, height=height)
            if board.cell_count > MAX_CELLS:
                continue
            for players in (2, 3, 4):
                if board.cell_count % players == 0:
                    pairs.append((board, players))
    return pairs


@pytest.mark.parametrize(("board", "players"), _legal_boards())
def test_every_legal_board_can_be_split_so_neighbours_are_always_enemies(
    board: BoardSize, players: int
) -> None:
    """§3.4. If this fails for some board, `Materialiser._shares` falls back to
    an unconstrained deal there rather than refusing to deal — but the opening
    on that board stops being the one the rules describe, so the guarantee is
    asserted over the whole space `validate_board` admits, not over the three
    default boards."""
    splits = contested_splits(board, players)
    assert splits, f"no contested split for {board} across {players} players"
    for split in splits:
        assert len(split) == players
        covered = [cell for part in split for cell in part]
        assert sorted(covered) == sorted(board.cells())
        assert {len(part) for part in split} == {board.cell_count // players}
        for part in split:
            owned = frozenset(part)
            for cell in part:
                touching = set(orthogonal_neighbours(cell, board)) & owned
                assert not touching, f"{cell} touches its own side at {touching}"


def test_a_split_leaves_every_cell_with_an_enemy_neighbour() -> None:
    """The point of the rule: no group opens the match with nothing to attack."""
    board = BoardSize(width=4, height=6)
    for split in contested_splits(board, 4):
        for part in split:
            for cell in part:
                assert orthogonal_neighbours(cell, board)


def test_stripings_that_only_rename_the_parts_are_one_split() -> None:
    """`(col + row) % 2` and its mirror describe the same checkerboard: a host
    pressing «перераздать» on a two-player board must not be offered the same
    cut twice as if it were two."""
    assert len(contested_splits(BoardSize(width=3, height=4), 2)) == 1


def test_a_board_that_does_not_divide_evenly_has_no_split() -> None:
    assert contested_splits(BoardSize(width=3, height=5), 2) == ()


def test_a_single_share_has_no_split() -> None:
    """One player owning everything is all self-adjacency; there is nothing to cut."""
    assert contested_splits(BoardSize(width=3, height=4), 1) == ()
