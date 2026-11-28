"""Data migrations, checked on PostgreSQL only (TEST_DATABASE_URL)."""

from uuid import UUID

import httpx
import pytest
from app.models.auth import Profile
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from tests.conftest import PG_URL, alembic


@pytest.mark.anyio
@pytest.mark.skipif(PG_URL is None, reason="needs TEST_DATABASE_URL")
async def test_fewer_slots_refunds_the_second_rack_and_mount(api: dict[str, object]) -> None:
    client: httpx.AsyncClient = api["client"]  # type: ignore[assignment]
    factory: async_sessionmaker[AsyncSession] = api["factory"]  # type: ignore[assignment]
    both = UUID((await client.post("/api/v1/auth/guest")).json()["user_id"])
    one = UUID((await client.post("/api/v1/auth/guest")).json()["user_id"])
    async with factory() as session:
        for user_id, data in (
            (both, {
                "emeralds": 3, "upgrades": {"weapon_rack": 2, "heavy_mount": 2, "perk_board": 3},
            }),
            (one, {"emeralds": 5, "upgrades": {"weapon_rack": 1, "heavy_mount": 1}}),
        ):
            profile = await session.get(Profile, user_id)
            assert profile is not None
            profile.data = data
        await session.commit()
    alembic("downgrade", "0009_changelog_posts")
    alembic("upgrade", "head")
    async with factory() as session:
        refunded = await session.get(Profile, both)
        kept = await session.get(Profile, one)
        assert refunded is not None and kept is not None
        assert refunded.data == {
            "emeralds": 3 + 16 + 40,
            "upgrades": {"weapon_rack": 1, "heavy_mount": 1, "perk_board": 3},
        }
        assert kept.data == {"emeralds": 5, "upgrades": {"weapon_rack": 1, "heavy_mount": 1}}
