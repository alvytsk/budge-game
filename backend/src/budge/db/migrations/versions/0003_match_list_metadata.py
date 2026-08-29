"""match list metadata

Revision ID: 0003
Revises: 0002

Four columns on §5.2's read model, for the admin list and nothing else.

Three of them — the board and the roster size — are a copy of what
`MatchCreated` says, and plan 2 deliberately kept them out: «copying them
into a non-authoritative projection would invite someone to trust the
copy». They are here now because the list has to show the shape of a match
that has no players yet, and the alternative is folding every log ever
written to draw one screen. The copy stays honest by being written in the
same two places the rest of the read model is: at creation, and again by
`projection.rebuild` from the log.

`archived_at` is different in kind: nothing in the log implies it, and
`rebuild` must not clear it — it is operator metadata about a row, like
`created_at` beside it, not a fold of events.
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Every match has a `match.created` at seq 1 — `MatchRepository.create`
# writes the row and that event in one transaction — so this fills every
# row, and the NOT NULL below is safe to take straight after it.
_BACKFILL = """
UPDATE matches AS m
SET board_width = (e.payload -> 'board' ->> 'width')::int,
    board_height = (e.payload -> 'board' ->> 'height')::int,
    player_count = (e.payload ->> 'player_count')::int
FROM match_events AS e
WHERE e.match_id = m.id AND e.seq = 1 AND e.type = 'match.created'
"""


def upgrade() -> None:
    op.add_column("matches", sa.Column("board_width", sa.Integer(), nullable=True))
    op.add_column("matches", sa.Column("board_height", sa.Integer(), nullable=True))
    op.add_column("matches", sa.Column("player_count", sa.Integer(), nullable=True))
    op.add_column(
        "matches", sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.execute(_BACKFILL)
    for column in ("board_width", "board_height", "player_count"):
        op.alter_column("matches", column, nullable=False)


def downgrade() -> None:
    op.drop_column("matches", "archived_at")
    op.drop_column("matches", "player_count")
    op.drop_column("matches", "board_height")
    op.drop_column("matches", "board_width")
