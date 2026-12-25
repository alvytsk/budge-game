"""Reading a pack: what counts as a picture, and what its answer is.

No network and no database here on purpose — this is the half of the import
where the unpleasant cases live (encodings, subdirectories, the junk a
desktop puts in a zip), and none of them need either.
"""

from pathlib import Path

from budge.media.digest import SNIFFED_TYPES
from budge.packs.archive import SUFFIX_TYPES, Pack
from support.packs import oem_zip_of, zip_of


def test_the_archive_name_is_the_theme_and_the_file_name_is_the_answer(
    tmp_path: Path,
) -> None:
    """The whole format, in one assertion.

    Kills on: the title taken from the full file name (so «Советское кино»
    becomes «Советское кино.zip»), or the answer keeping its suffix — both
    end up read aloud to the room exactly as stored.
    """
    with Pack(zip_of(tmp_path / "Советское_кино.zip", ["Золотой_телёнок.jpg"])) as pack:
        assert pack.title == "Советское кино"
        assert [entry.answer for entry in pack.entries] == ["Золотой телёнок"]


def test_a_name_that_is_already_spaced_survives(tmp_path: Path) -> None:
    """Underscores stand in for spaces where a space is awkward; a file that
    simply has spaces in it is not a special case.

    Kills on: splitting on underscores and re-joining, or any transform that
    only works when the name has one.
    """
    with Pack(zip_of(tmp_path / "Советское кино.zip", ["Три плюс два.jpg"])) as pack:
        assert pack.title == "Советское кино"
        assert pack.entries[0].answer == "Три плюс два"


def test_a_lower_case_archive_name_becomes_a_capitalised_title(tmp_path: Path) -> None:
    """One batch of archives is named by hand, and half of it comes back
    lower-cased.

    Kills on: passing the archive's stem through unchanged — «астрономия»
    would sit in the console's list between «Валюта» and «Даты», which is
    the one place the operator reads all the titles at once.
    """
    with Pack(zip_of(tmp_path / "виды спорта.zip", ["Хоккей.jpg"])) as pack:
        assert pack.title == "Виды спорта"


def test_capitalising_a_title_leaves_the_rest_of_it_alone(tmp_path: Path) -> None:
    """Kills on: `str.capitalize`, which lower-cases everything after the
    first letter — «секрет Антона» would become «Секрет антона», and whose
    secret it is is the half of that title that carries the meaning."""
    with Pack(zip_of(tmp_path / "секрет Антона.zip", ["Винс Картер.jpg"])) as pack:
        assert pack.title == "Секрет Антона"


def test_a_dot_inside_the_name_is_not_a_suffix(tmp_path: Path) -> None:
    """Kills on: cutting the answer at the first dot rather than at the
    suffix — «Спортлото-82.jpg» is fine either way, but «Не.может.быть.jpg»
    would be read aloud as «Не»."""
    with Pack(zip_of(tmp_path / "Кино.zip", ["Не.может.быть.jpg"])) as pack:
        assert pack.entries[0].answer == "Не.может.быть"


def test_cp866_names_come_back_as_cyrillic(tmp_path: Path) -> None:
    """An archive from Explorer on a Russian Windows says nothing about its
    encoding, and `zipfile` then reads the names as cp437.

    Kills on: trusting `info.filename` — every answer in such a pack would
    reach the host's screen as «ç«½«Γ«⌐», and the pictures would be in the
    library under those names for good.
    """
    archive = oem_zip_of(
        tmp_path / "Советское_кино.zip", ["Золотой_телёнок.jpg", "Три_плюс_два.jpg"]
    )
    with Pack(archive) as pack:
        assert [entry.answer for entry in pack.entries] == ["Золотой телёнок", "Три плюс два"]


def test_a_cp866_entry_can_still_be_read(tmp_path: Path) -> None:
    """The decoded name is for the operator; `ZipFile.read` needs the key the
    archive actually holds.

    Kills on: `PackEntry.name` set to the decoded name — every read would
    raise `KeyError`, and only on the archives that needed decoding.
    """
    archive = oem_zip_of(tmp_path / "Кино.zip", ["Золотой_телёнок.jpg"])
    with Pack(archive) as pack:
        assert pack.read(pack.entries[0]).startswith(b"\x89PNG")


def test_only_pictures_are_entries(tmp_path: Path) -> None:
    """Kills on: taking every entry — a `.txt` would be uploaded and refused
    with a 415, stopping an import over a file nobody meant to include."""
    archive = zip_of(
        tmp_path / "Кино.zip",
        ["Чародеи.jpg", "readme.txt", "Thumbs.db", "подкаталог/", "Карнавал.PNG"],
    )
    with Pack(archive) as pack:
        assert [entry.answer for entry in pack.entries] == ["Карнавал", "Чародеи"]


def test_macos_resource_forks_are_not_pictures(tmp_path: Path) -> None:
    """A zip made in Finder carries `__MACOSX/._name.jpg` beside every file:
    same suffix, a few hundred bytes of metadata inside.

    Kills on: filtering by suffix alone — every picture would arrive twice,
    and the duplicate would be a broken image on the projector.
    """
    archive = zip_of(
        tmp_path / "Кино.zip",
        ["Чародеи.jpg", "__MACOSX/._Чародеи.jpg", ".DS_Store", "._Чародеи.jpg"],
    )
    with Pack(archive) as pack:
        assert [entry.answer for entry in pack.entries] == ["Чародеи"]


def test_pictures_in_subdirectories_are_named_by_their_file(tmp_path: Path) -> None:
    """Kills on: the answer built from the whole path — «сканы/Карнавал»
    would be what the host reads aloud."""
    archive = zip_of(tmp_path / "Кино.zip", ["сканы/Карнавал.jpg"])
    with Pack(archive) as pack:
        assert pack.entries[0].answer == "Карнавал"


def test_entries_come_back_in_a_predictable_order(tmp_path: Path) -> None:
    """`position` in the library follows this order, and «the order they
    happened to be added to the zip» is not an order the operator can
    predict or reproduce.

    Kills on: returning `infolist()` untouched.
    """
    archive = zip_of(tmp_path / "Кино.zip", ["Чародеи.jpg", "Карнавал.jpg", "Афоня.jpg"])
    with Pack(archive) as pack:
        assert [entry.answer for entry in pack.entries] == ["Афоня", "Карнавал", "Чародеи"]


def test_an_archive_without_pictures_has_no_entries(tmp_path: Path) -> None:
    """The refusal itself belongs to the importer — what is checked here is
    that this is the empty case it will see."""
    with Pack(zip_of(tmp_path / "Пусто.zip", ["readme.txt"])) as pack:
        assert pack.entries == ()


def test_the_declared_type_follows_the_suffix(tmp_path: Path) -> None:
    """Kills on: one hardcoded type for every entry. The server sniffs the
    bytes anyway, but a JPEG announced as `image/png` is a claim this
    process has no reason to make and a reader every reason to distrust."""
    archive = zip_of(tmp_path / "Кино.zip", ["Чародеи.jpg", "Карнавал.png"])
    with Pack(archive) as pack:
        assert {entry.answer: entry.content_type for entry in pack.entries} == {
            "Чародеи": "image/jpeg",
            "Карнавал": "image/png",
        }


def test_every_accepted_type_has_a_suffix() -> None:
    """A format the server learns to accept and this table does not know
    about drops silently out of every import: the files are skipped, and the
    operator is told the archive has no pictures in it.

    Kills on: adding a type to `SNIFFED_TYPES` without a suffix for it.
    """
    assert set(SUFFIX_TYPES.values()) == set(SNIFFED_TYPES)
