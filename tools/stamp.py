"""Gives every file of the website an address that changes with each commit.

    python tools/stamp.py web 854a5fe

Browsers keep the files of a page for a while. Without this, a visitor can get the new page with
the old styles or scripts just after an update. It runs on GitHub on the copy that is published.
"""
import re
import sys
from pathlib import Path


def stamp(text, version):
    """Adds ?v=version to the addresses of our own scripts, styles and data."""
    name = r'(?:\./|\.\./)?[\w./${}-]+\.(?:js|css|json|bin|webp)'                 # a file next to the page, never https://
    return re.sub(rf'(["`])({name})\1', rf'\1\2?v={version}\1', text)


def main(folder, version):
    for file in sorted(Path(folder).glob("*")):                          # the pages and our own scripts, not lib/
        if file.suffix in (".html", ".js"):
            file.write_text(stamp(file.read_text(encoding="utf-8"), version), encoding="utf-8")


if __name__ == "__main__":
    main(*sys.argv[1:])
