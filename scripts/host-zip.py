"""Create the Windows ZIP, retaining executable bits for Unix extractors."""

from pathlib import Path
from shutil import copyfileobj
from sys import argv
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


with ZipFile(argv[1], "w") as archive:
    for path in sorted(Path(argv[2]).rglob("*")):
        if path.is_dir():
            archive.write(path)
            continue
        info = ZipInfo.from_file(path, strict_timestamps=False)
        info.create_system = 3  # Unix file modes in the high 16 bits.
        info.external_attr = (0o100755 if path.suffix.lower() == ".exe" else 0o100644) << 16
        info.compress_type = ZIP_DEFLATED
        with path.open("rb") as source, archive.open(info, "w") as dest:
            copyfileobj(source, dest)
