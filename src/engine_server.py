import os
import sqlite3
from contextlib import asynccontextmanager
import anyio.to_thread
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from src.engine.routers.catalog import router as catalog_router
from src.engine.routers.metabolic import router as metabolic_router
from src.engine.routers.ingest import router as ingest_router
from src.engine.routers.song_updates import router as song_updates_router
from src.engine.routers.album_updates import router as album_updates_router
from src.engine.routers.audio import router as audio_router
from src.engine.routers.spotify import router as spotify_router
from src.engine.routers.tools import router as tools_router
from src.engine.routers.mutations import router as mutations_router
from src.engine.routers.audit import router as audit_router
from src.engine.routers.multi_edit import router as multi_edit_router
from src.engine.routers.settings import router as settings_router
from src.engine.routers.rules import router as rules_router
from src.engine.routers.duplicate_detection import router as duplicate_detection_router
from src.engine.routers.jazler import router as jazler_router
import uuid
from src.services.logger import logger, request_id_var
from src.services.config_service import reload_settings
from src.engine.config import TRUSTED_ORIGINS, get_db_path
from src.data.schema import SCHEMA_SQL, build_trigger_sql

_SEARCH_SHADOW_COLUMNS = [
    ("ArtistNames", "DisplayName_Search"),
    ("MediaSources", "MediaName_Search"),
    ("Albums", "AlbumTitle_Search"),
]


def _migrate_search_columns(conn: sqlite3.Connection) -> None:
    """Idempotent: add the diacritic-stripped shadow columns to pre-existing DBs.
    Fresh DBs already have them via SCHEMA_SQL; this only fires on legacy schemas."""
    for table, col in _SEARCH_SHADOW_COLUMNS:
        existing = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
        if col not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} TEXT")
            logger.info(f"[EngineServer] Migrated: added {table}.{col}")


def _migrate_changelog(conn: sqlite3.Connection) -> None:
    """Drop legacy ChangeLog table if it has the old column schema.
    The old stub used different column names; SCHEMA_SQL will recreate it correctly."""
    existing_cols = {row[1] for row in conn.execute("PRAGMA table_info(ChangeLog)")}
    if existing_cols and "table_name" not in existing_cols:
        conn.execute("DROP TABLE ChangeLog")
        logger.info("[EngineServer] Migrated: dropped legacy ChangeLog (wrong schema)")


def _ensure_db():
    db_path = get_db_path()
    abs_path = db_path.resolve()
    cwd = os.getcwd()
    logger.info(f"[EngineServer] DB init: raw={db_path} resolved={abs_path} cwd={cwd}")
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.create_collation(
        "UTF8_NOCASE",
        lambda s1, s2: (s1.lower() > s2.lower()) - (s1.lower() < s2.lower()),
    )
    _migrate_changelog(conn)
    conn.executescript(SCHEMA_SQL)
    _migrate_search_columns(conn)
    conn.execute("INSERT OR IGNORE INTO Types (TypeID, TypeName) VALUES (1, 'Song')")
    conn.executescript(build_trigger_sql(conn))
    conn.commit()
    conn.close()
    logger.info(f"[EngineServer] DB ready at {abs_path}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    _ensure_db()
    for w in reload_settings():
        logger.warning(f"[EngineServer] settings.json could not be loaded: {w}")
    yield


app = FastAPI(title="GOSLING2 Engine", lifespan=lifespan)


@app.middleware("http")
async def add_request_id_middleware(request: Request, call_next):
    req_id = f"req_{uuid.uuid4().hex[:4]}"
    token = request_id_var.set(req_id)

    logger.debug(f"[EngineServer] -> {request.method} {request.url.path}")
    try:
        response = await call_next(request)
        logger.debug(
            f"[EngineServer] <- {request.method} {request.url.path} ({response.status_code})"
        )
        return response
    except Exception as e:
        logger.error(
            f"[EngineServer] <- {request.method} {request.url.path} FAILED: {e}"
        )
        raise
    finally:
        request_id_var.reset(token)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    msgs = [e.get("msg", "validation error") for e in exc.errors()]
    try:
        body = await request.body()
        logger.warning(
            f"[EngineServer] 422 {request.method} {request.url.path} "
            f"errors={msgs} body={body.decode('utf-8', errors='replace')[:500]}"
        )
    except Exception:
        logger.warning(
            f"[EngineServer] 422 {request.method} {request.url.path} errors={msgs}"
        )
    return JSONResponse(status_code=422, content={"detail": "; ".join(msgs)})


# CORS middleware (restricted to trusted origins - Audit #4)
app.add_middleware(
    CORSMiddleware,
    allow_origins=TRUSTED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/", response_class=HTMLResponse)
async def get_dashboard():
    """Serve the single-page dashboard."""
    logger.info("[EngineServer] Serving Dashboard UI")
    template_path = os.path.join(
        os.path.dirname(__file__), "templates", "dashboard.html"
    )

    if not os.path.exists(template_path):
        logger.error(f"[EngineServer] Dashboard template missing at: {template_path}")
        raise HTTPException(status_code=404, detail="Dashboard UI template not found")

    def _read_file():
        with open(template_path, "r", encoding="utf-8") as f:
            return f.read()

    html = await anyio.to_thread.run_sync(_read_file)
    logger.debug(f"[EngineServer] Loaded dashboard template ({len(html)} bytes)")
    return html


app.include_router(catalog_router)
app.include_router(metabolic_router)
app.include_router(ingest_router)
app.include_router(song_updates_router)
app.include_router(album_updates_router)
app.include_router(audio_router)
app.include_router(spotify_router)
app.include_router(tools_router)
app.include_router(mutations_router)
app.include_router(audit_router)
app.include_router(multi_edit_router)
app.include_router(settings_router)
app.include_router(rules_router)
app.include_router(duplicate_detection_router)
app.include_router(jazler_router)
app.mount(
    "/static",
    StaticFiles(directory=os.path.join(os.path.dirname(__file__), "static")),
    name="static",
)
