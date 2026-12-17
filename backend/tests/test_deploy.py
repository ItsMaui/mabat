"""The Windows install pieces: the API serving the frontend, and the bundle's library tooling (deploy/windows)."""
import importlib
import importlib.resources
import inspect
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.static import mount_frontend

DEPLOY = Path(__file__).resolve().parents[2] / "deploy" / "windows"
needs_deploy = pytest.mark.skipif(not DEPLOY.is_dir(), reason="deploy/ is not in the API image")


def _deploy_module(name: str):
    sys.path.insert(0, str(DEPLOY))
    try:
        return importlib.import_module(name)
    finally:
        sys.path.remove(str(DEPLOY))


def test_mount_frontend(tmp_path):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<html>app</html>")
    (web / "assets" / "a.js").write_text("js")
    (tmp_path / "secret.txt").write_text("secret")
    app = FastAPI()

    @app.get("/api/thing")
    def thing():
        return {"ok": True}

    mount_frontend(app, str(web))
    c = TestClient(app)
    assert c.get("/api/thing").json() == {"ok": True}
    assert c.get("/api/nope").status_code == 404
    for path in ("/", "/phonebook", "/works/123", "/assets/missing.js"):
        r = c.get(path)
        assert r.status_code == 200 and r.text == "<html>app</html>" and r.headers["cache-control"] == "no-cache"
    r = c.get("/assets/a.js")
    assert r.text == "js" and "immutable" in r.headers["cache-control"]
    assert c.get("/%2E%2E/secret.txt").text == "<html>app</html>"  # nothing outside the folder


@needs_deploy
def test_libpack(tmp_path):
    libpack = _deploy_module("libpack")
    site = tmp_path / "lib"
    (site / "mbpkg" / "data").mkdir(parents=True)
    (site / "mbpkg" / "__init__.py").write_text("from .mod import value\n")
    (site / "mbpkg" / "mod.py").write_text(
        "from pathlib import Path\n\ndef value():\n    return (Path(__file__).parent / 'data' / 'x.txt').read_text()\n"
    )
    (site / "mbpkg" / "data" / "x.txt").write_text("data next to the code")
    (site / "mbns" / "inner").mkdir(parents=True)  # a namespace package (no __init__.py)
    (site / "mbns" / "inner" / "deep.py").write_text("NAME = 'deep'  # שלום\n")
    (site / "mbtop.py").write_text("TOP = 1\n")

    assert libpack.pack(site, tmp_path / "sources.txt") == 4
    assert not list(site.rglob("*.py"))  # moved into the pack; the data stays
    assert (site / "mbpkg" / "data" / "x.txt").is_file()

    finder = libpack.install(site, tmp_path / "sources.txt")
    try:
        import mbns.inner.deep
        import mbpkg
        import mbtop

        assert mbpkg.value() == "data next to the code"
        assert mbtop.TOP == 1 and mbns.inner.deep.NAME == "deep"
        assert mbpkg.__file__ == str(site.resolve() / "mbpkg" / "__init__.py")
        assert "return (Path(__file__)" in inspect.getsource(sys.modules["mbpkg.mod"])
        assert importlib.resources.files("mbpkg").joinpath("data/x.txt").read_text() == "data next to the code"
    finally:
        sys.meta_path.remove(finder)
        sys.path.remove(str(site.resolve()))
        for name in [m for m in sys.modules if m.split(".")[0] in ("mbpkg", "mbns", "mbtop")]:
            del sys.modules[name]


@needs_deploy
def test_trim_rules():
    keep = _deploy_module("trim_site").keep
    assert keep("fastapi/routing.py")
    assert keep("numpy/_core/_multiarray_umath.cp312-win_amd64.pyd")
    assert keep("numpy.libs/msvcp140-abc.dll")
    assert keep("tzdata/zoneinfo/Asia/Jerusalem")
    assert keep("pydantic-2.14.4.dist-info/METADATA")
    assert keep("PIL/ImageDraw.py")  # sources cost nothing (they are packed)
    assert keep("ortools/.libs/ortools.dll") and keep("ortools/sat/python/cp_model.py")

    assert not keep("pandas/core/frame.py")
    assert not keep("tzdata/zoneinfo/Europe/London")
    assert not keep("numpy/_core/tests/test_api.py")
    assert not keep("numpy/random/_generator.cp312-win_amd64.pyd")
    assert not keep("pydantic-2.14.4.dist-info/RECORD")
    assert not keep("sqlalchemy/dialects/mysql/base.py")
    assert not keep("lxml/objectify.cp312-win_amd64.pyd")
    assert not keep("PIL/_imagingtk.cp312-win_amd64.pyd")
    assert not keep("ortools/linear_solver/pywraplp.py")
    assert not keep("fastapi/__init__.pyi")
