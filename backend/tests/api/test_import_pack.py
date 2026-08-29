"""A pack of pictures reaches the library against the live system.

The same walk as `tests/packs/test_importer.py`, but with real PostgreSQL
and MinIO underneath it — so this is the only place that proves the bytes in
a zip end up fetchable under the digest the row names, and that the answers
read back out of the database are the ones the file names carried.
"""

from pathlib import Path

import pytest

# The same `Caller` over ASGI the demo's integration test defines. One copy:
# a second would be three lines saying the same thing, free to drift.
from api.conftest import running_app
from api.test_demo_seed import HttpxCaller, log_in
from budge.api.app import build_app
from budge.api.settings import ApiSettings
from budge.packs.importer import ImportPlan, run
from support.packs import oem_zip_of, zip_of

pytestmark = pytest.mark.integration


async def test_a_pack_becomes_a_theme_whose_pictures_can_be_fetched(
    clean_db: None, clean_bucket: None, api_settings: ApiSettings, tmp_path: Path
) -> None:
    """§7.6 end to end: the row names a digest, and the store serves those
    bytes back under it.

    Kills on: an import that stores the picture but writes a different
    address — every image would 404 on the projector, and only there.
    """
    archive = zip_of(tmp_path / "Советское_кино.zip", ["Чародеи.jpg", "Карнавал.jpg"])

    async with running_app(build_app(api_settings)) as client:
        await log_in(client)
        report = await run(HttpxCaller(client), ImportPlan(archives=(archive,)))
        categories = (await client.get("/api/library/categories")).json()
        detail = (
            await client.get(f"/api/library/categories/{report.packs[0].category_id}")
        ).json()
        fetched = [
            await client.get(f"/api/media/{image['media_sha256']}")
            for image in detail["images"]
        ]

    assert [row["title"] for row in categories] == ["Советское кино"]
    assert categories[0]["active_image_count"] == 2
    assert [image["answer_text"] for image in detail["images"]] == ["Карнавал", "Чародеи"]
    assert [response.status_code for response in fetched] == [200, 200]
    assert {response.headers["content-type"] for response in fetched} == {"image/png"}


async def test_an_archive_from_a_russian_windows_reads_correctly(
    clean_db: None, clean_bucket: None, api_settings: ApiSettings, tmp_path: Path
) -> None:
    """cp866 names, no UTF-8 flag — and what matters is the text that ends up
    in the database, because that is what the host reads aloud.

    Kills on: the decoding done for the log and not for `answer_text`.
    """
    archive = oem_zip_of(tmp_path / "Советское_кино.zip", ["Золотой_телёнок.jpg"])

    async with running_app(build_app(api_settings)) as client:
        await log_in(client)
        report = await run(HttpxCaller(client), ImportPlan(archives=(archive,)))
        detail = (
            await client.get(f"/api/library/categories/{report.packs[0].category_id}")
        ).json()

    assert detail["category"]["title"] == "Советское кино"
    assert [image["answer_text"] for image in detail["images"]] == ["Золотой телёнок"]


async def test_a_second_import_adds_no_rows(
    clean_db: None, clean_bucket: None, api_settings: ApiSettings, tmp_path: Path
) -> None:
    """Idempotence against the real catalogue, where the duplicate would be
    a second row rather than a second entry in a dict."""
    archive = zip_of(tmp_path / "Валюта.zip", ["Дирхам_ОАЭ.jpg", "Турецкая_лира.jpg"])

    async with running_app(build_app(api_settings)) as client:
        await log_in(client)
        caller = HttpxCaller(client)
        first = await run(caller, ImportPlan(archives=(archive,)))
        second = await run(caller, ImportPlan(archives=(archive,)))
        categories = (await client.get("/api/library/categories")).json()
        detail = (
            await client.get(f"/api/library/categories/{first.packs[0].category_id}")
        ).json()

    assert second.packs[0].created is False
    assert second.packs[0].images_added == 0
    assert len(categories) == 1
    assert len(detail["images"]) == 2
