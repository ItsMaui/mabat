"""One text file for every Python source file of the bundled libraries.

The IDF network's software transfer allows 1,000 files in total (archives are opened and counted), and the
libraries MABAT runs on are ~900 `.py` files. So the bundle keeps them in a single UTF-8 text file, each source
after a marker line, and this module's finder imports them from it. Everything that is not Python source
(compiled extensions `.pyd`, DLLs, templates, time-zone data) stays on disk at its usual place: a module gets
`__file__` = its real path inside the library folder, so code that finds its data next to `__file__` works, and
the normal path finder still loads the `.pyd` files of a package.

Build:   python libpack.py pack <site-packages dir> <out file>   (moves the .py files out of the folder)
Runtime: libpack.install(<library folder>, <pack file>) before importing anything from the libraries.
"""

from __future__ import annotations

import importlib.abc
import importlib.resources.abc
import importlib.machinery
import importlib.util
import re
import sys
from pathlib import Path

MARKER = "#~~~~ mabat-libpack ~~~~ "
CODING = re.compile(rb"^[ \t\f]*#.*?coding[:=][ \t]*([-\w.]+)")


# ------------------------------------------------------------------ build


def pack(site: Path, out: Path) -> int:
    """Write every .py under `site` into `out` and delete it from `site`; returns the number of files."""
    files = sorted(p for p in site.rglob("*.py") if p.is_file())
    with out.open("w", encoding="utf-8", newline="\n") as f:
        f.write("# MABAT: Python sources of the bundled libraries, one file each after a marker line.\n")
        f.write("# Read by libpack.py (deploy/windows). Not executed as a whole.\n")
        for p in files:
            raw = p.read_bytes()
            for line in raw.splitlines()[:2]:
                m = CODING.match(line)
                if m and m.group(1).decode().lower().replace("_", "-") not in ("utf-8", "utf8"):
                    raise SystemExit(f"{p}: source encoding {m.group(1).decode()} is not supported")
            text = raw.decode("utf-8-sig").replace("\r\n", "\n")
            if MARKER in text:
                raise SystemExit(f"{p}: contains the pack marker")
            f.write(f"{MARKER}{p.relative_to(site).as_posix()}\n")
            f.write(text if text.endswith("\n") else text + "\n")
    for p in files:
        p.unlink()
    for d in sorted((p for p in site.rglob("*") if p.is_dir()), key=lambda p: len(p.parts), reverse=True):
        if not any(d.iterdir()):
            d.rmdir()
    return len(files)


# ------------------------------------------------------------------ runtime


def read(pack_file: Path) -> dict[str, str]:
    sources: dict[str, str] = {}
    name = None
    lines: list[str] = []
    with pack_file.open(encoding="utf-8") as f:
        for line in f:
            if line.startswith(MARKER):
                if name is not None:
                    sources[name] = "".join(lines)
                name, lines = line[len(MARKER):].strip(), []
            elif name is not None:
                lines.append(line)
    if name is not None:
        sources[name] = "".join(lines)
    return sources


class _Reader(importlib.resources.abc.TraversableResources):
    def __init__(self, directory: Path):
        self.directory = directory

    def files(self):
        return self.directory


class PackLoader(importlib.abc.SourceLoader):
    def __init__(self, finder: "PackFinder", fullname: str, rel: str):
        self.finder, self.fullname, self.rel = finder, fullname, rel
        self.path = str(finder.root / rel)

    def get_filename(self, fullname=None):
        return self.path

    def get_data(self, path):
        rel = self.finder.rel_of(path)
        if rel is not None and rel in self.finder.sources:
            return self.finder.sources[rel].encode("utf-8")
        with open(path, "rb") as f:  # a real file (e.g. a package's data next to its code)
            return f.read()

    def is_package(self, fullname):
        return self.rel.endswith("/__init__.py")

    def get_resource_reader(self, fullname):
        return _Reader(Path(self.path).parent) if self.is_package(fullname) else None


class PackFinder(importlib.abc.MetaPathFinder):
    def __init__(self, root: Path, sources: dict[str, str]):
        self.root = root
        self.sources = sources
        self.dirs = {r.rsplit("/", 1)[0] for r in sources if "/" in r}
        self.dirs |= {d.rsplit("/", i)[0] for d in list(self.dirs) for i in range(1, d.count("/") + 1)}

    def rel_of(self, path) -> str | None:
        try:
            return Path(path).relative_to(self.root).as_posix()
        except ValueError:
            return None

    def find_spec(self, fullname, path=None, target=None):
        base = fullname.replace(".", "/")
        if path is not None:  # a submodule: only of packages that live in our root
            if not any(self.rel_of(p) is not None for p in path):
                return None
        elif "." in fullname:
            return None
        for rel in (f"{base}/__init__.py", f"{base}.py"):
            if rel in self.sources:
                loader = PackLoader(self, fullname, rel)
                spec = importlib.util.spec_from_file_location(
                    fullname, loader.path, loader=loader,
                    submodule_search_locations=[str(self.root / base)] if rel.endswith("__init__.py") else None,
                )
                return spec
        if base in self.dirs and not (self.root / base).is_dir():  # a namespace package with no files left on disk
            spec = importlib.machinery.ModuleSpec(fullname, None, is_package=True)
            spec.submodule_search_locations = [str(self.root / base)]
            return spec
        return None


def install(root: Path, pack_file: Path) -> PackFinder:
    root = Path(root).resolve()
    finder = PackFinder(root, read(Path(pack_file)))
    # first on the path, so the bundle's own builds (.pyd files, namespace packages such as google) win over
    # anything an installed Python may have in its site-packages
    if str(root) in sys.path:
        sys.path.remove(str(root))
    sys.path.insert(0, str(root))
    sys.meta_path.insert(0, finder)
    return finder


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] != "pack":
        raise SystemExit(__doc__)
    n = pack(Path(sys.argv[2]), Path(sys.argv[3]))
    print(f"packed {n} files")
