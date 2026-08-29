"""§8's library, filled from packs of pictures — over the real API.

Why HTTP and not the catalogue directly, when this process could open the
database: `POST /api/media` is where bytes are sniffed, digested and stored
(§7.6), and `POST …/images` is where ruling 4's «the store already holds
that digest» is checked. An importer that wrote rows itself would be a
second way into the library, and §5.3 keeps exactly one — so it would also
be the one way in that skips both of those checks.

Idempotent the way §G.6 makes the demo idempotent, and for the same reason:
an operator who adds five files to a zip and runs this again should get five
new pictures, not a second copy of the theme. A category is matched by
title, a picture by its answer text — and by *every* picture's answer, not
only the active ones, so a re-import cannot resurrect what the operator
switched off.

Archives are imported one whole archive at a time. A failure stops the rest
rather than continuing past it: the answer to a refused upload is nearly
always to fix the archive and run the command again, which is safe.
"""

from dataclasses import dataclass
from pathlib import Path
from typing import Any
from zipfile import BadZipFile

# The protocol is the demo's only because the demo needed it first (see its
# module docstring). Re-declaring it here would be two copies of one
# contract, free to drift; `budge.demo.http.UrllibCaller` satisfies both.
from budge.demo.seed import Caller
from budge.packs.archive import SUFFIX_TYPES, Pack, PackEntry


@dataclass(frozen=True, slots=True)
class ImportPlan:
    archives: tuple[Path, ...]
    title: str | None = None
    """Overrides the archive's own name. Meaningful for one archive only —
    the command line refuses it for several, since every one of them would
    then be imported into the same theme."""

    is_secret: bool = False


@dataclass(frozen=True, slots=True)
class ImportedPack:
    """What one archive did, in the terms the operator asked about."""

    title: str
    category_id: str
    created: bool
    images_added: int
    images_total: int


@dataclass(frozen=True, slots=True)
class ImportReport:
    packs: tuple[ImportedPack, ...]


class ImportFailed(RuntimeError):
    """A call, or an archive, the import cannot continue past."""


async def _expect(
    caller: Caller,
    method: str,
    path: str,
    *,
    what: str,
    json: object | None = None,
    body: bytes | None = None,
    content_type: str | None = None,
) -> Any:
    """One call, or a failure that names what was being imported.

    Deliberately not `demo.seed._expect`: every route touched here is plain
    REST, so there is no outcome envelope to inspect — and `what` is the
    whole diagnostic. An import of fifty files that stopped with «413» and
    no file name would leave the operator opening the archive one picture at
    a time to find out which.
    """
    status, payload = await caller.call(
        method, path, json=json, body=body, content_type=content_type
    )
    if status not in (200, 201):
        raise ImportFailed(f"{what}: {method} {path} ответил {status}: {payload}")
    return payload


async def _upload(caller: Caller, pack: Pack, entry: PackEntry, category_id: str) -> None:
    what = f"{pack.path.name} → {entry.name}"
    stored = await _expect(
        caller,
        "POST",
        "/api/media",
        what=what,
        body=pack.read(entry),
        content_type=entry.content_type,
    )
    await _expect(
        caller,
        "POST",
        f"/api/library/categories/{category_id}/images",
        what=what,
        json={"media_sha256": str(stored["media_sha256"]), "answer_text": entry.answer},
    )


async def _import_pack(caller: Caller, pack: Pack, plan: ImportPlan) -> ImportedPack:
    title = plan.title if plan.title is not None else pack.title
    # Both checks run before anything is created: an archive that cannot
    # produce a playable theme must not leave an empty one behind, which is
    # the state §8 calls a content defect and the one an operator is least
    # likely to notice before the show.
    if not title:
        raise ImportFailed(
            f"{pack.path.name}: название темы пустое — переименуйте архив или передайте --title"
        )
    if not pack.entries:
        raise ImportFailed(
            f"{pack.path.name}: в архиве нет картинок — ожидались файлы "
            f"{', '.join(sorted(SUFFIX_TYPES))}"
        )
    nameless = [entry.name for entry in pack.entries if not entry.answer]
    if nameless:
        raise ImportFailed(
            f"{pack.path.name}: из имени файла не выходит текста ответа: "
            f"{', '.join(nameless)}"
        )

    existing = {
        str(row["title"]): row
        for row in await _expect(
            caller, "GET", "/api/library/categories", what=pack.path.name
        )
    }
    found = existing.get(title)
    created = found is None
    if found is None:
        found = await _expect(
            caller,
            "POST",
            "/api/library/categories",
            what=pack.path.name,
            json={"title": title, "is_secret": plan.is_secret},
        )
    # There is deliberately no `else` editing the category that was found:
    # `is_secret` decides whether the theme is somebody's secret in a match
    # being prepared right now, and a top-up run must not flip it.
    category_id = str(found["id"])

    detail = await _expect(
        caller, "GET", f"/api/library/categories/{category_id}", what=pack.path.name
    )
    have = {str(image["answer_text"]) for image in detail["images"]}

    added = 0
    for entry in pack.entries:
        if entry.answer in have:
            continue
        await _upload(caller, pack, entry, category_id)
        # Added here as well as in the database: two files in one archive
        # can carry the same answer — the same picture in two subdirectories
        # — and the second one is a duplicate whether or not the first was
        # uploaded a moment ago.
        have.add(entry.answer)
        added += 1

    return ImportedPack(
        title=title,
        category_id=category_id,
        created=created,
        images_added=added,
        images_total=len(have),
    )


async def run(caller: Caller, plan: ImportPlan) -> ImportReport:
    """Every archive in the plan, in the order the operator named them."""
    imported = []
    for path in plan.archives:
        try:
            pack = Pack(path)
        except (OSError, BadZipFile) as unreadable:
            # A mistyped path and a `.rar` renamed to `.zip` are both
            # ordinary operator mistakes, and both used to arrive as a
            # traceback out of `zipfile` — through the same command whose
            # every other failure is one line naming the file.
            raise ImportFailed(f"{path}: не читается как zip-архив ({unreadable})") from None
        with pack:
            imported.append(await _import_pack(caller, pack, plan))
    return ImportReport(packs=tuple(imported))
