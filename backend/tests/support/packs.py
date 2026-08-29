"""Building the zip archives an operator would hand `budge import-pack`.

Two builders, because the interesting half of `packs.archive` is what an
archive says its names are. `zip_of` writes what any modern tool writes —
UTF-8 names, flag 11 set. `oem_zip_of` writes what Explorer on a Russian
Windows writes: the same names in cp866, with no flag saying so.

`oem_zip_of` patches the file after `zipfile` has written it because
`zipfile` will not produce such an archive on purpose: a name it cannot
encode as ASCII is always written as UTF-8 with the flag set. The
placeholder is chosen to be exactly as long in bytes as the cp866 name that
replaces it, so every offset the archive records stays true.
"""

from collections.abc import Sequence
from pathlib import Path
from zipfile import ZipFile

from budge.demo.pictures import PALETTE, solid_png


def picture(index: int = 0) -> bytes:
    """Real image bytes — `POST /api/media` sniffs them and would refuse a
    placeholder string, so the tests that go through the API need these and
    the ones that do not lose nothing by using them too."""
    return solid_png(PALETTE[index % len(PALETTE)][1])


def zip_of(path: Path, names: Sequence[str]) -> Path:
    """An ordinary archive: UTF-8 names, real picture bytes under each.

    Picture bytes even under a name like `readme.txt`: what the importer
    skips it for is the suffix, and giving the entry plausible content means
    a test that passes cannot be passing because the bytes were wrong.
    A name ending in `/` is written as a directory entry.
    """
    with ZipFile(path, "w") as archive:
        for index, name in enumerate(names):
            archive.writestr(name, b"" if name.endswith("/") else picture(index))
    return path


def oem_zip_of(path: Path, names: Sequence[str]) -> Path:
    """An archive with cp866 names and no UTF-8 flag."""
    placeholders: dict[bytes, bytes] = {}
    with ZipFile(path, "w") as archive:
        for index, name in enumerate(names):
            encoded = name.encode("cp866")
            # Zero-padded to the encoded length, so the substitution moves
            # nothing: every offset the archive records stays true. Digits
            # and full-length, so the same run of bytes turning up inside a
            # compressed picture is not a realistic worry.
            placeholder = f"{index:0{len(encoded)}d}"
            placeholders[placeholder.encode("ascii")] = encoded
            archive.writestr(placeholder, picture(index))
    raw = path.read_bytes()
    for written, encoded in placeholders.items():
        raw = raw.replace(written, encoded)
    path.write_bytes(raw)
    return path
