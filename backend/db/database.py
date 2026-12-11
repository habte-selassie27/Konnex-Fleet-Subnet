"""SQLModel engine + session management (async).

Status: COMPLETE (Phase 6).
SQLite (aiosqlite) for dev, PostgreSQL (prod) via DATABASE_URL.
"""

from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlmodel import SQLModel


def async_database_url(url: str) -> str:
    """Pick the async driver for a plain URL (``postgresql://`` -> asyncpg).

    docker-compose and most hosting providers hand out ``postgresql://`` or
    ``postgres://`` URLs; the async engine needs an explicit async driver.
    """
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+asyncpg://" + url[len(prefix) :]
    if url.startswith("sqlite://"):
        return "sqlite+aiosqlite://" + url[len("sqlite://") :]
    return url


class Database:
    """Async database facade over SQLModel metadata."""

    def __init__(self, url: str) -> None:
        self._engine = create_async_engine(async_database_url(url))
        self._session_factory = async_sessionmaker(self._engine, expire_on_commit=False)

    @property
    def engine(self) -> AsyncEngine:
        """Underlying SQLAlchemy async engine."""
        return self._engine

    async def create_all(self) -> None:
        """Create all registered tables."""
        async with self._engine.begin() as connection:
            await connection.run_sync(SQLModel.metadata.create_all)

    async def dispose(self) -> None:
        """Dispose of the engine's connection pool."""
        await self._engine.dispose()

    def session(self) -> AsyncSession:
        """Create a new async session."""
        return self._session_factory()
