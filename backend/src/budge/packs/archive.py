"""One zip of pictures, read as the rows it will become.

The format is deliberately trivial: the archive's name is the theme, each
file name inside it is the answer, and underscores stand in for spaces
(`Советское_кино.zip`, `Золотой_телёнок.jpg`). A pack can then be assembled
in a file manager, with no manifest and no second editor — the name the
operator gave the file already carries the only text this system needs.

Nothing here opens a socket or writes to disk: this module reads an archive
and says what is in it, and `budge.packs.importer` does the importing. They
are split so that the name-parsing — where every unpleasant case with
encodings lives — is testable without a network and without a database.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from types import TracebackType
from typing import Self
from zipfile import ZipFile, ZipInfo

# Suffix -> the type these bytes are sent to `POST /api/media` as. Keyed by
# suffix because that is all a file name carries; the server decides the
# real type by sniffing the bytes (`media.digest.sniff`) and this header
# does not affect that verdict. `test_every_accepted_type_has_a_suffix`
# holds this table against `SNIFFED_TYPES`: a format the server learned to
# accept but this map did not would silently drop out of every import, and
# the operator would be told the archive has no pictures in it.
SUFFIX_TYPES: Mapping[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
}

# What macOS packs alongside the real files. Entries under `__MACOSX/` are
# resource forks carrying the same names with a `._` prefix — by suffix they
# are indistinguishable from pictures, so without this every picture would
# arrive in the theme twice, the second time as a broken stub.
_RESOURCE_FORKS = "__MACOSX/"


@dataclass(frozen=True, slots=True)
class PackEntry:
    """One picture inside the archive, not yet read."""

    name: str
    """Its path inside the archive: what the bytes are read by, and what an
    error message names."""

    answer: str
    """What the host reads aloud — the file name without its suffix."""

    content_type: str


def title_of(name: str) -> str:
    """A file or archive name, as a human-readable title.

    One function for both, because the rule is one rule: a space is awkward
    in a file name (and on some systems impossible), and an underscore is
    what it gets replaced with.
    """
    return name.replace("_", " ").strip()


def capitalised(title: str) -> str:
    """A theme's title, starting with a capital letter.

    Archives are named in a file manager, and a file manager is where case
    goes untended: the same batch arrives as `Достопримечательности.zip`
    and `астрономия.zip`. Both names are equally correct as file names, and
    the second one is wrong on the host's screen, where the titles are read
    down a list beside each other.

    Not `str.capitalize`, which lower-cases the rest: «секрет Антона» would
    become «Секрет антона», and the name it is somebody's secret about is
    the one word in the title that must keep its capital. Only the first
    character is touched, so a title already spelled the way the operator
    wants — `pH`, `iPhone` — is only ever left alone or given a capital it
    would have had anyway.
    """
    return title[:1].upper() + title[1:]


def _decode(info: ZipInfo) -> str:
    """The entry's name, not its shadow in cp437.

    `zipfile` decodes a name as UTF-8 only when the archive says so — bit 11
    of `flag_bits`. Otherwise the standard says the name is cp437, and
    `zipfile` obliges. An archive built by Explorer on a Russian Windows
    stores its names in cp866: the same bytes read as cp437 give
    «Ð—Ð¾Ð»Ð¾Ñ‚Ð¾Ð¹» where «Золотой» was written — and that name would go
    into `answer_text`, which is to say onto the host's screen.

    The round trip through cp437 is exact: all 256 bytes are defined in it,
    so `encode` reproduces the stored bytes byte for byte. All 256 are
    defined in cp866 too, which is why this is two codecs and not a chain of
    attempts — and why an ASCII name comes out of both identically.
    """
    if info.flag_bits & 0x800:
        return info.filename
    return info.filename.encode("cp437").decode("cp866")


def _is_picture(name: str) -> bool:
    inside = PurePosixPath(name)
    if name.startswith(_RESOURCE_FORKS) or inside.name.startswith("."):
        return False
    return inside.suffix.lower() in SUFFIX_TYPES


class Pack:
    """An open archive: the theme's title, its pictures, one read at a time.

    Bytes are read on demand rather than all at once: a picture may be up to
    20 MB (`ApiSettings.max_upload_bytes`), and a hundred of those held in
    memory at once — to send them one after another — is a gigabyte nobody
    here needs.
    """

    def __init__(self, path: Path) -> None:
        self._path = path
        self._zip = ZipFile(path)
        self._title = capitalised(title_of(path.stem))
        entries = []
        for info in self._zip.infolist():
            if info.is_dir():
                continue
            name = _decode(info)
            if not _is_picture(name):
                continue
            inside = PurePosixPath(name)
            entries.append(
                PackEntry(
                    # `info.filename`, not the decoded `name`: this is the
                    # key `ZipFile.read` looks up, and for a cp866 archive
                    # the decoded form is not a key the archive has.
                    name=info.filename,
                    answer=title_of(inside.stem),
                    content_type=SUFFIX_TYPES[inside.suffix.lower()],
                )
            )
        # By answer rather than by the name inside the archive: the name may
        # sit in a subdirectory, and «in zip order» is the order the files
        # happened to be added in, which is no order at all. The operator
        # reorders `position` by hand afterwards, but what they start from
        # should be predictable.
        self._entries = tuple(sorted(entries, key=lambda entry: entry.answer))

    @property
    def path(self) -> Path:
        return self._path

    @property
    def title(self) -> str:
        return self._title

    @property
    def entries(self) -> tuple[PackEntry, ...]:
        return self._entries

    def read(self, entry: PackEntry) -> bytes:
        return self._zip.read(entry.name)

    def close(self) -> None:
        self._zip.close()

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        kind: type[BaseException] | None,
        value: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.close()
