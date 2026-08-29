"""The import walk, against the routes it actually calls.

The transport is fake, as in `tests/demo/test_seed.py`: what is checked here
is which calls are made, in what order, and what is skipped on a second run.
That the same walk works against a live PostgreSQL and MinIO is proved by
`tests/api/test_import_pack.py`.
"""

import hashlib
from pathlib import Path
from typing import Any

import pytest

from budge.packs.importer import ImportedPack, ImportFailed, ImportPlan, run
from support.packs import zip_of


class FakeLibrary:
    """The library and media routes, answering the way the real ones do.

    `POST /api/media` digests the bytes rather than counting calls, because
    that is the property the real route has (§7.6) and an importer that
    re-uploaded the same picture must not look like it stored two.
    """

    def __init__(self) -> None:
        self.categories: list[dict[str, Any]] = []
        self.images: dict[str, list[dict[str, Any]]] = {}
        self.media: set[str] = set()
        self.uploads = 0

    def category(self, title: str) -> dict[str, Any]:
        return next(row for row in self.categories if row["title"] == title)

    def answers(self, title: str) -> list[str]:
        return [image["answer_text"] for image in self.images[self.category(title)["id"]]]

    async def call(
        self,
        method: str,
        path: str,
        *,
        json: object | None = None,
        body: bytes | None = None,
        content_type: str | None = None,
    ) -> tuple[int, object]:
        if method == "GET" and path == "/api/library/categories":
            return 200, list(self.categories)
        if method == "POST" and path == "/api/media":
            assert body is not None
            self.uploads += 1
            digest = hashlib.sha256(body).hexdigest()
            self.media.add(digest)
            return 201, {"media_sha256": digest, "content_type": content_type, "bytes": len(body)}
        if method == "POST" and path == "/api/library/categories":
            assert isinstance(json, dict)
            row = {
                "id": f"cat-{len(self.categories)}",
                "title": json["title"],
                "is_secret": json["is_secret"],
                "is_active": True,
                "version": 1,
                "active_image_count": 0,
            }
            self.categories.append(row)
            self.images[row["id"]] = []
            return 201, row
        if method == "GET" and path.startswith("/api/library/categories/"):
            category_id = path.rsplit("/", 1)[-1]
            row = next(row for row in self.categories if row["id"] == category_id)
            return 200, {"category": row, "images": list(self.images[category_id])}
        if method == "POST" and path.endswith("/images"):
            assert isinstance(json, dict)
            category_id = path.split("/")[-2]
            # Ruling 4: the route refuses a digest the store does not hold.
            assert json["media_sha256"] in self.media
            image = {
                "id": f"img-{len(self.images[category_id])}",
                "media_sha256": json["media_sha256"],
                "answer_text": json["answer_text"],
                "position": len(self.images[category_id]),
                "is_active": True,
            }
            self.images[category_id].append(image)
            return 201, image
        raise AssertionError(f"unexpected {method} {path}")


def plan(*archives: Path, title: str | None = None, is_secret: bool = False) -> ImportPlan:
    return ImportPlan(archives=archives, title=title, is_secret=is_secret)


async def test_an_archive_becomes_a_theme_with_every_picture(tmp_path: Path) -> None:
    """Kills on: the title or the answers taken from anywhere but the file
    names, and on a walk that uploads the bytes without ever adding the
    row — which would leave a theme with no pictures in it."""
    archive = zip_of(tmp_path / "Советское_кино.zip", ["Чародеи.jpg", "Карнавал.jpg"])
    api = FakeLibrary()

    report = await run(api, plan(archive))

    assert api.category("Советское кино")["is_secret"] is False
    assert api.answers("Советское кино") == ["Карнавал", "Чародеи"]
    assert report.packs[0].created is True
    assert report.packs[0].images_added == 2
    assert report.packs[0].images_total == 2


async def test_every_row_names_the_digest_the_store_answered_with(tmp_path: Path) -> None:
    """§7.6: the address is computed from the bytes, by the server.

    Kills on: an importer that digests the file itself and sends that — two
    different pictures could then claim one address, and the row would name
    bytes the store may never have been given.
    """
    archive = zip_of(tmp_path / "Кино.zip", ["Чародеи.jpg", "Карнавал.jpg"])
    api = FakeLibrary()

    await run(api, plan(archive))

    assert {image["media_sha256"] for image in api.images["cat-0"]} == api.media


async def test_a_second_run_adds_nothing(tmp_path: Path) -> None:
    """The operator's habit is to re-run the command, not to remember
    whether they already ran it.

    Kills on: matching the category by anything but its title, or not
    looking at what it already holds — the theme would double in size on
    every run.
    """
    archive = zip_of(tmp_path / "Кино.zip", ["Чародеи.jpg", "Карнавал.jpg"])
    api = FakeLibrary()

    await run(api, plan(archive))
    uploads_after_first = api.uploads
    report = await run(api, plan(archive))

    assert len(api.categories) == 1
    assert api.answers("Кино") == ["Карнавал", "Чародеи"]
    assert api.uploads == uploads_after_first
    assert report.packs[0] == ImportedPack(
        title="Кино",
        category_id="cat-0",
        created=False,
        images_added=0,
        images_total=2,
    )


async def test_a_re_run_tops_up_only_what_is_new(tmp_path: Path) -> None:
    """The reason the whole thing is idempotent by answer rather than by
    «has this archive been imported»: an operator adds five files to the zip
    and expects five pictures.

    Kills on: skipping the archive whole when its category exists.
    """
    api = FakeLibrary()
    await run(api, plan(zip_of(tmp_path / "Кино.zip", ["Чародеи.jpg"])))
    bigger = zip_of(tmp_path / "Кино.zip", ["Чародеи.jpg", "Карнавал.jpg"])

    report = await run(api, plan(bigger))

    assert api.answers("Кино") == ["Чародеи", "Карнавал"]
    assert report.packs[0].images_added == 1
    assert report.packs[0].images_total == 2


async def test_a_picture_switched_off_is_not_brought_back(tmp_path: Path) -> None:
    """§5.3's soft delete is a decision, and re-running an import must not
    quietly undo it.

    Kills on: deduplicating against active images only — the picture the
    operator switched off after it fell flat in front of the room would be
    back in the deck, under a second row.
    """
    api = FakeLibrary()
    archive = zip_of(tmp_path / "Кино.zip", ["Чародеи.jpg"])
    await run(api, plan(archive))
    api.images["cat-0"][0]["is_active"] = False

    report = await run(api, plan(archive))

    assert len(api.images["cat-0"]) == 1
    assert report.packs[0].images_added == 0


async def test_one_answer_twice_in_an_archive_is_one_picture(tmp_path: Path) -> None:
    """Two subdirectories, one file name — «Карнавал» would be declared
    twice in the same theme, and the second copy is not a second question.

    Kills on: deduplicating only against what the library already had, which
    is empty on a first run.
    """
    archive = zip_of(tmp_path / "Кино.zip", ["сканы/Карнавал.jpg", "кадры/Карнавал.jpg"])
    api = FakeLibrary()

    report = await run(api, plan(archive))

    assert api.answers("Кино") == ["Карнавал"]
    assert report.packs[0].images_added == 1


async def test_an_archive_without_pictures_leaves_no_theme_behind(tmp_path: Path) -> None:
    """§8 calls a category with no pictures a content defect, and an empty
    theme created by a failed import is one nobody would look for.

    Kills on: creating the category before reading the archive.
    """
    archive = zip_of(tmp_path / "Кино.zip", ["readme.txt"])
    api = FakeLibrary()

    with pytest.raises(ImportFailed, match="нет картинок"):
        await run(api, plan(archive))

    assert api.categories == []


async def test_an_archive_with_no_name_left_stops_the_import(tmp_path: Path) -> None:
    """`_.zip` reduces to an empty title, and the API would take it: an
    unnamed theme on the board is a cell the host cannot announce.

    Kills on: an empty title passed through to `POST /api/library/categories`.
    """
    archive = zip_of(tmp_path / "_.zip", ["Чародеи.jpg"])
    api = FakeLibrary()

    with pytest.raises(ImportFailed, match="название темы пустое"):
        await run(api, plan(archive))

    assert api.categories == []


async def test_a_picture_with_no_answer_stops_the_import(tmp_path: Path) -> None:
    """`answer_text` is what the host reads aloud; the API accepts an empty
    string and the room would get a picture nobody can score.

    Kills on: letting an empty answer through, and on checking it only after
    the earlier pictures have already been uploaded.
    """
    archive = zip_of(tmp_path / "Кино.zip", ["Чародеи.jpg", "_.jpg"])
    api = FakeLibrary()

    with pytest.raises(ImportFailed, match="текста ответа"):
        await run(api, plan(archive))

    assert api.categories == []
    assert api.uploads == 0


async def test_the_title_can_be_given_instead_of_taken(tmp_path: Path) -> None:
    """Kills on: `--title` accepted and ignored — the theme would be named
    after a file the operator explicitly overrode."""
    archive = zip_of(tmp_path / "scan_2026_08.zip", ["Чародеи.jpg"])
    api = FakeLibrary()

    await run(api, plan(archive, title="Советское кино"))

    assert [row["title"] for row in api.categories] == ["Советское кино"]


async def test_a_secret_theme_is_created_secret(tmp_path: Path) -> None:
    """§8: a secret is «та же сущность с пометкой `is_secret`», and a pack
    of pictures is exactly as good a secret as it is a theme.

    Kills on: `--secret` dropped on the way to the create call.
    """
    archive = zip_of(tmp_path / "Секрет.zip", ["Чародеи.jpg"])
    api = FakeLibrary()

    await run(api, plan(archive, is_secret=True))

    assert api.categories[0]["is_secret"] is True


async def test_topping_up_does_not_flip_an_existing_flag(tmp_path: Path) -> None:
    """The flag decides whether the theme is somebody's secret in a match
    being prepared right now.

    Kills on: re-asserting `is_secret` from the plan on every run — a
    top-up run without `--secret` would turn a player's secret into an
    ordinary theme, and the deal would put it on the board face up.
    """
    archive = zip_of(tmp_path / "Секрет.zip", ["Чародеи.jpg"])
    api = FakeLibrary()
    await run(api, plan(archive, is_secret=True))

    await run(api, plan(zip_of(tmp_path / "Секрет.zip", ["Чародеи.jpg", "Карнавал.jpg"])))

    assert api.categories[0]["is_secret"] is True


async def test_each_archive_gets_its_own_theme(tmp_path: Path) -> None:
    """Kills on: the first archive's category reused for the rest — the
    second pack's pictures would land in the first pack's theme."""
    first = zip_of(tmp_path / "Валюта.zip", ["Дирхам_ОАЭ.jpg"])
    second = zip_of(tmp_path / "Советское_кино.zip", ["Чародеи.jpg"])
    api = FakeLibrary()

    report = await run(api, plan(first, second))

    assert [row["title"] for row in api.categories] == ["Валюта", "Советское кино"]
    assert [pack.title for pack in report.packs] == ["Валюта", "Советское кино"]


async def test_a_refused_upload_names_the_file(tmp_path: Path) -> None:
    """A pack is fifty files; «413» on its own means opening the archive and
    trying them one at a time.

    Kills on: a failure message built from the route alone.
    """

    class RefusingLibrary(FakeLibrary):
        async def call(self, method: str, path: str, **kwargs: object) -> tuple[int, object]:
            if path == "/api/media":
                return 413, {"detail": "at most 20971520 bytes"}
            return await super().call(method, path, **kwargs)  # type: ignore[arg-type]

    archive = zip_of(tmp_path / "Кино.zip", ["Чародеи.jpg"])

    with pytest.raises(ImportFailed, match="Чародеи.jpg"):
        await run(RefusingLibrary(), plan(archive))


async def test_a_file_that_is_not_an_archive_is_reported_not_raised(tmp_path: Path) -> None:
    """A mistyped path and a `.rar` renamed to `.zip` are ordinary operator
    mistakes.

    Kills on: letting `zipfile`'s own exception out — the CLI catches
    `ImportFailed` and nothing else, so the operator would get a traceback
    from a command whose every other failure is one line.
    """
    not_a_zip = tmp_path / "Кино.zip"
    not_a_zip.write_bytes(b"Rar!\x1a\x07\x00")

    with pytest.raises(ImportFailed, match="Кино.zip"):
        await run(FakeLibrary(), plan(not_a_zip))

    missing = tmp_path / "Нет_такого.zip"
    with pytest.raises(ImportFailed, match="Нет_такого.zip"):
        await run(FakeLibrary(), plan(missing))
