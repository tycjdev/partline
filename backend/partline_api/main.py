from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from partline_api.config import get_settings
from partline_api.routes import admin, auth, products, quotes


def create_app() -> FastAPI:
    app = FastAPI(title="Partline", version="1.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json")
    for r in (auth.router, admin.router, products.router, quotes.router):
        app.include_router(r)

    @app.get("/health")
    def health():
        return {"ok": True}

    @app.middleware("http")
    async def security_headers(request, call_next):
        resp = await call_next(request)
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "same-origin")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        if request.url.path.startswith("/api/"):
            resp.headers.setdefault("Cache-Control", "no-store") if "model" not in request.url.path else None
        return resp

    static = get_settings().static_dir
    if static and Path(static).exists():
        app.mount("/assets", StaticFiles(directory=Path(static) / "assets", check_dir=False), name="assets")

        @app.get("/", include_in_schema=False)
        def index():
            return FileResponse(Path(static) / "index.html")

        @app.get("/{path:path}", include_in_schema=False)
        def files(path: str):
            if path.startswith("api/"):
                return JSONResponse({"detail": "Not found"}, status_code=404)
            f = (Path(static) / path).resolve()
            if f.is_file() and Path(static).resolve() in f.parents:
                return FileResponse(f)
            return FileResponse(Path(static) / "index.html")

    return app


app = create_app()
