"""async_database_url — plain DB URLs get an async driver (compose uses postgresql://)."""

from backend.db.database import async_database_url


def test_postgres_urls_use_asyncpg() -> None:
    assert async_database_url("postgresql://u:p@db/fleet") == "postgresql+asyncpg://u:p@db/fleet"
    assert async_database_url("postgres://u:p@db/fleet") == "postgresql+asyncpg://u:p@db/fleet"


def test_explicit_drivers_are_untouched() -> None:
    url = "sqlite+aiosqlite:///./fleet_dev.db"
    assert async_database_url(url) == url
    assert async_database_url("postgresql+asyncpg://db/x") == "postgresql+asyncpg://db/x"


def test_plain_sqlite_gets_aiosqlite() -> None:
    assert async_database_url("sqlite:///./x.db") == "sqlite+aiosqlite:///./x.db"
