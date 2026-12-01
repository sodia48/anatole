"""Isolated, database-free FastAPI entry point for Smart Match PR previews.

This app intentionally exposes only published mortgage facts. It does not import
the full Anatole API router, account services, or PostgreSQL configuration.
"""

from fastapi import FastAPI

from app.api.routes import shopping

app = FastAPI(title="Anatole Smart Match preview", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(shopping.router, prefix="/api/v1/shopping")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
