"""Trim an installed site-packages folder down to what MABAT runs.

The IDF network's software transfer counts every file (archives are opened and counted) and allows 1,000 in
total, so the bundle keeps only the modules the app loads. Python sources cost one file in all (libpack.py), so the
rules here remove what is not source: extension modules, DLLs and data of the parts MABAT never imports
(traced over the full test suite and the running server: migrations, every API, the daily order, backups),
plus tests, type stubs and build headers everywhere. `verify_trim.py` checks them: the same trim on a Linux site, then the
whole test suite against it.

Usage: python trim_site.py <site-packages dir>   (also imported by build_bundle.py)
"""

from __future__ import annotations

import re
import shutil
import sys
from pathlib import Path

# Not needed at all. pandas is replaced by pandas_stub (OR-Tools imports it, MABAT never uses it).
# pybind11_abseil: an OR-Tools extension module the CP-SAT Python module never imports.
DROP_TOP = {"pandas", "pandas.libs", "dateutil", "bin", "share", "pybind11_abseil"}
DROP_DIST = re.compile(r"^(pandas|python_dateutil|six)-.*\.dist-info$")

# Anywhere: build and typing files, tests, caches.
DROP_ANY = re.compile(
    r"(^|/)(tests?|testing|__pycache__|include|includes|_pyinstaller|doc)/"
    r"|\.(pyi|pxd|pxi|pyx|h|hpp|c|cpp|lib|a|pyc)$"
    r"|(^|/)(py\.typed|conftest\.py)$"
)

# dist-info: METADATA only (importlib.metadata.version needs it).
DIST_KEEP = {"METADATA"}

# Per package: drop these sub-paths (prefix match).
DROP_SUB = {
    "numpy": (
        "f2py/", "fft/", "random/", "polynomial/", "ma/", "typing/", "char/", "rec/", "strings/",
        "ctypeslib/", "core/", "matlib.py", "_configtool.py", "_core/lib/",
        "_core/_multiarray_tests.", "_core/_operand_flag_tests.", "_core/_rational_tests.", "_core/_simd.",
        "_core/_struct_ufunc_tests.", "_core/_umath_tests.",
    ),
    "sqlalchemy": (
        "dialects/mssql/", "dialects/mysql/", "dialects/oracle/", "dialects/sqlite/", "connectors/",
        "ext/asyncio/", "ext/mypy/",
    ),
}

# Per package: keep only these sub-paths (prefix match); everything else in the package goes.
KEEP_ONLY = {
    "tzdata": (
        "__init__.py", "zoneinfo/__init__.py", "zoneinfo/UTC",
        "zoneinfo/Asia/__init__.py", "zoneinfo/Asia/Jerusalem",
        "zoneinfo/Etc/__init__.py", "zoneinfo/Etc/UTC",
    ),
    "lxml": ("__init__.py", "_elementpath.", "etree."),
    "ortools": (
        "__init__.py", ".libs/",
        "sat/__init__.py", "sat/cp_model_pb2.py", "sat/sat_parameters_pb2.py", "sat/python/",
        "util/__init__.py", "util/python/",
    ),
    # python-pptx reads picture sizes with Pillow: the core and the formats an order logo can be.
    "PIL": tuple(
        f"{m}." for m in (
            "__init__", "_binary", "_deprecate", "_util", "_version", "_typing", "Image", "ImageFile",
            "ImageMode", "ImagePalette", "ImageColor", "ImageFont", "ImageOps", "ImageSequence", "ImageChops",
            "ExifTags", "TiffTags", "TiffImagePlugin", "PngImagePlugin", "JpegImagePlugin", "JpegPresets",
            "MpoImagePlugin", "WebPImagePlugin", "GifImagePlugin", "BmpImagePlugin", "PpmImagePlugin",
            "_imaging", "_imagingft", "_webp", "_imagingmath",
        )
    ),
}


# Packages whose .py files all stay (they cost no files: libpack.py puts every .py in one file).
PY_FREE = {"PIL"}


def keep(rel: str) -> bool:
    top, _, sub = rel.partition("/")
    if top in DROP_TOP or DROP_DIST.match(top):
        return False
    if top.endswith(".dist-info"):
        return sub in DIST_KEEP
    if DROP_ANY.search(rel):
        return False
    if top in KEEP_ONLY and not (top in PY_FREE and rel.endswith(".py")):
        return any(sub.startswith(p) for p in KEEP_ONLY[top])
    if top in DROP_SUB:
        return not any(sub.startswith(p) for p in DROP_SUB[top])
    return True


def trim(site: Path) -> tuple[int, int]:
    """Delete what `keep` rejects; returns (removed, kept) file counts."""
    removed = kept = 0
    for path in sorted(site.rglob("*")):
        if not path.is_file():
            continue
        if keep(path.relative_to(site).as_posix()):
            kept += 1
        else:
            path.unlink()
            removed += 1
    for d in sorted((p for p in site.rglob("*") if p.is_dir()), key=lambda p: len(p.parts), reverse=True):
        if not any(d.iterdir()):
            d.rmdir()
    return removed, kept


def add_pandas_stub(site: Path) -> None:
    shutil.copy(Path(__file__).with_name("pandas_stub") / "pandas.py", site / "pandas.py")


if __name__ == "__main__":
    target = Path(sys.argv[1])
    r, k = trim(target)
    add_pandas_stub(target)
    print(f"removed {r}, kept {k + 1}")
