"""Profile reads and versioned upgrade purchases."""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.errors import ApiError, ErrorCode, ErrorResponse
from app.db import get_session
from app.models.auth import AuthIdentity, Profile, User
from app.services.achievements import grant_achievements
from app.services.content import get_content
from app.services.daily import DailyResponse, daily_view, game_day, pick_quests, today_state
from app.services.economy import (
    open_items,
    unlocked_heroes,
    unlocked_locations,
    unlocked_speeds,
    upgrade_cost,
)
from app.services.tokens import current_user, utcnow

router = APIRouter(tags=["profile"], responses={
    401: {"model": ErrorResponse}, 403: {"model": ErrorResponse},
    404: {"model": ErrorResponse}, 409: {"model": ErrorResponse},
})
SessionDep = Annotated[AsyncSession, Depends(get_session)]
UserDep = Annotated[User, Depends(current_user)]


class IdentityResponse(BaseModel):
    provider: str
    subject: str


class ProfileResponse(BaseModel):
    user_id: uuid.UUID
    is_guest: bool
    is_admin: bool
    caps: int
    emeralds: int
    version: int
    schema_version: int
    best_time_s: int
    upgrades: dict[str, int]
    runs_count: int
    bosses_killed: list[str]
    unlocks: list[str]
    milestones: dict[str, list[int]]
    achievements: list[str]
    achievements_unclaimed: list[str]
    daily: DailyResponse
    unlocked_locations: list[str]
    unlocked_heroes: list[str]
    #: Weapons and perks that runs may offer (open, reached by progress or bought).
    open_items: list[str]
    #: Game speeds (percent) open per location.
    speeds: dict[str, list[int]]
    #: Best boss win speed per location and hero.
    wins: dict[str, dict[str, int]]
    #: Hero experience not spent yet, per hero.
    hero_xp: dict[str, int]
    #: Bought hero ranks (0..len(balance.heroXp.rankCosts)), per hero.
    hero_ranks: dict[str, int]
    #: One-run boosts bought for emeralds; the next run takes them all.
    boosts: list[str]
    identities: list[IdentityResponse]


class BuyRequest(BaseModel):
    expected_version: int = Field(ge=0)


def today_daily(data: dict[str, Any]) -> DailyResponse:
    content = get_content()
    rules = content.balance["daily"]
    day = game_day(utcnow(), rules)
    return daily_view(data, pick_quests(day, content.category("daily"), rules), day, rules)


async def profile_response(session: AsyncSession, user: User, profile: Profile) -> ProfileResponse:
    identities = (await session.scalars(
        select(AuthIdentity).where(AuthIdentity.user_id == user.id)
    )).all()
    data = profile.data or {}
    return ProfileResponse(
        user_id=user.id, is_guest=user.is_guest, is_admin=user.is_admin, caps=profile.caps,
        emeralds=data.get("emeralds", 0),
        version=profile.version, schema_version=profile.schema_version,
        best_time_s=profile.best_time_s, upgrades=data.get("upgrades", {}),
        runs_count=data.get("runs_count", 0),
        bosses_killed=sorted(data.get("bosses_killed", [])),
        unlocks=sorted(data.get("unlocks", [])), milestones=data.get("milestones", {}),
        achievements=data.get("achievements", []),
        achievements_unclaimed=data.get("achievements_unclaimed", []),
        daily=today_daily(data),
        unlocked_heroes=unlocked_heroes(get_content().category("heroes"), data),
        open_items=open_items(
            {**get_content().category("weapons"), **get_content().category("passives")}, data,
        ),
        unlocked_locations=unlocked_locations(
            get_content().category("locations"), data.get("bosses_killed", []),
        ),
        speeds={
            location: unlocked_speeds(get_content().balance["speeds"], data, location)
            for location in get_content().category("locations")
        },
        wins=data.get("wins", {}),
        hero_xp=data.get("hero_xp", {}),
        hero_ranks=data.get("hero_ranks", {}),
        boosts=list(data.get("boosts", [])),
        identities=[IdentityResponse(provider=item.provider, subject=item.subject)
                    for item in identities],
    )


@router.get("/profile", response_model=ProfileResponse)
async def get_profile(user: UserDep, session: SessionDep) -> ProfileResponse:
    profile = await session.get(Profile, user.id)
    if profile is None:
        raise ApiError(404, ErrorCode.not_found, "Профиль не найден")
    return await profile_response(session, user, profile)


@router.post("/upgrades/{upgrade_id}/buy", response_model=ProfileResponse)
async def buy_upgrade(
    upgrade_id: str, body: BuyRequest, user: UserDep, session: SessionDep,
) -> ProfileResponse:
    upgrade = get_content().category("upgrades").get(upgrade_id)
    if upgrade is None:
        raise ApiError(404, ErrorCode.not_found, "Улучшение не найдено")
    profile = await session.scalar(
        select(Profile).where(Profile.user_id == user.id).with_for_update()
    )
    if profile is None:
        raise ApiError(404, ErrorCode.not_found, "Профиль не найден")
    if profile.version != body.expected_version:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    upgrades: dict[str, int] = dict((profile.data or {}).get("upgrades", {}))
    level = upgrades.get(upgrade_id, 0)
    if level >= upgrade["maxLevel"]:
        raise ApiError(409, ErrorCode.conflict, "Достигнут максимальный уровень")
    cost = upgrade_cost(upgrade, level)
    data = dict(profile.data or {})
    caps = emeralds = 0
    if upgrade.get("currency") == "emeralds":
        emeralds = cost
    else:
        caps = cost
    if profile.caps < caps:
        raise ApiError(409, ErrorCode.conflict, "Недостаточно монет")
    if data.get("emeralds", 0) < emeralds:
        raise ApiError(409, ErrorCode.conflict, "Недостаточно изумрудов")
    result = await session.execute(
        update(Profile).where(
            Profile.user_id == user.id, Profile.version == body.expected_version,
            Profile.caps >= caps,
        ).values(caps=Profile.caps - caps, version=Profile.version + 1)
        .returning(Profile.user_id)
    )
    if result.scalar_one_or_none() is None:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    upgrades[upgrade_id] = level + 1
    data["upgrades"] = upgrades
    if emeralds:
        data["emeralds"] = data.get("emeralds", 0) - emeralds
    profile.data = data
    await session.commit()
    await session.refresh(profile)
    return await profile_response(session, user, profile)


@router.post("/unlocks/{item_id}/buy", response_model=ProfileResponse)
async def buy_unlock(
    item_id: str, body: BuyRequest, user: UserDep, session: SessionDep,
) -> ProfileResponse:
    """Opens a weapon or perk for runs; paid with emeralds, kept in profile.data."""
    content = get_content()
    item = content.category("weapons").get(item_id) or content.category("passives").get(item_id)
    cost = (item or {}).get("unlock", {}).get("emeralds")
    if cost is None:
        raise ApiError(404, ErrorCode.not_found, "Предмет не найден")
    # The row lock together with the version check serializes every profile change.
    profile = await session.scalar(
        select(Profile).where(Profile.user_id == user.id).with_for_update()
    )
    if profile is None:
        raise ApiError(404, ErrorCode.not_found, "Профиль не найден")
    if profile.version != body.expected_version:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    data = profile.data or {}
    unlocks = list(data.get("unlocks", []))
    if item_id in unlocks:
        raise ApiError(409, ErrorCode.conflict, "Уже открыто")
    emeralds = data.get("emeralds", 0)
    if emeralds < cost:
        raise ApiError(409, ErrorCode.conflict, "Недостаточно изумрудов")
    data, _ = grant_achievements(
        content.category("achievements"),
        {**data, "emeralds": emeralds - cost, "unlocks": [*unlocks, item_id]}, None,
    )
    changed = await session.execute(
        update(Profile).where(
            Profile.user_id == user.id, Profile.version == body.expected_version,
        ).values(version=Profile.version + 1, data=data).returning(Profile.user_id)
    )
    if changed.scalar_one_or_none() is None:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    await session.commit()
    await session.refresh(profile)
    return await profile_response(session, user, profile)


@router.post("/heroes/{hero_id}/rank", response_model=ProfileResponse)
async def buy_hero_rank(
    hero_id: str, body: BuyRequest, user: UserDep, session: SessionDep,
) -> ProfileResponse:
    """Raises a hero by one rank for that hero's own experience."""
    content = get_content()
    heroes = content.category("heroes")
    if hero_id not in heroes:
        raise ApiError(404, ErrorCode.not_found, "Герой не найден")
    profile = await session.scalar(
        select(Profile).where(Profile.user_id == user.id).with_for_update()
    )
    if profile is None:
        raise ApiError(404, ErrorCode.not_found, "Профиль не найден")
    if profile.version != body.expected_version:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    data = dict(profile.data or {})
    if hero_id not in unlocked_heroes(heroes, data):
        raise ApiError(403, ErrorCode.locked, "Герой ещё не открыт")
    costs = [int(cost) for cost in content.balance["heroXp"]["rankCosts"]]
    ranks: dict[str, int] = dict(data.get("hero_ranks", {}))
    points: dict[str, int] = dict(data.get("hero_xp", {}))
    rank = ranks.get(hero_id, 0)
    if rank >= len(costs):
        raise ApiError(409, ErrorCode.conflict, "Достигнут максимальный уровень")
    if points.get(hero_id, 0) < costs[rank]:
        raise ApiError(409, ErrorCode.conflict, "Недостаточно опыта героя")
    points[hero_id] = points.get(hero_id, 0) - costs[rank]
    ranks[hero_id] = rank + 1
    changed = await session.execute(
        update(Profile).where(
            Profile.user_id == user.id, Profile.version == body.expected_version,
        ).values(
            version=Profile.version + 1, data={**data, "hero_xp": points, "hero_ranks": ranks},
        ).returning(Profile.user_id)
    )
    if changed.scalar_one_or_none() is None:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    await session.commit()
    await session.refresh(profile)
    return await profile_response(session, user, profile)


@router.post("/boosts/{boost_id}/buy", response_model=ProfileResponse)
async def buy_boost(
    boost_id: str, body: BuyRequest, user: UserDep, session: SessionDep,
) -> ProfileResponse:
    """Buys a one-run boost for emeralds; it waits in profile.data until the next run starts."""
    boost = get_content().category("boosts").get(boost_id)
    if boost is None:
        raise ApiError(404, ErrorCode.not_found, "Усиление не найдено")
    profile = await session.scalar(
        select(Profile).where(Profile.user_id == user.id).with_for_update()
    )
    if profile is None:
        raise ApiError(404, ErrorCode.not_found, "Профиль не найден")
    if profile.version != body.expected_version:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    data = dict(profile.data or {})
    boosts = list(data.get("boosts", []))
    if boost_id in boosts:
        raise ApiError(409, ErrorCode.conflict, "Уже куплено на следующий забег")
    emeralds = data.get("emeralds", 0)
    cost = int(boost["emeralds"])
    if emeralds < cost:
        raise ApiError(409, ErrorCode.conflict, "Недостаточно изумрудов")
    data["emeralds"] = emeralds - cost
    data["boosts"] = [*boosts, boost_id]
    changed = await session.execute(
        update(Profile).where(
            Profile.user_id == user.id, Profile.version == body.expected_version,
        ).values(version=Profile.version + 1, data=data).returning(Profile.user_id)
    )
    if changed.scalar_one_or_none() is None:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    await session.commit()
    await session.refresh(profile)
    return await profile_response(session, user, profile)


@router.post("/achievements/{achievement_id}/claim", response_model=ProfileResponse)
async def claim_achievement(
    achievement_id: str, body: BuyRequest, user: UserDep, session: SessionDep,
) -> ProfileResponse:
    achievement = get_content().category("achievements").get(achievement_id)
    if achievement is None:
        raise ApiError(404, ErrorCode.not_found, "Достижение не найдено")
    profile = await session.scalar(
        select(Profile).where(Profile.user_id == user.id).with_for_update()
    )
    if profile is None:
        raise ApiError(404, ErrorCode.not_found, "Профиль не найден")
    if profile.version != body.expected_version:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    data = profile.data or {}
    waiting = list(data.get("achievements_unclaimed", []))
    if achievement_id not in waiting:
        raise ApiError(409, ErrorCode.conflict, "Награда уже получена или ещё не заслужена")
    waiting.remove(achievement_id)
    changed = await session.execute(
        update(Profile).where(
            Profile.user_id == user.id, Profile.version == body.expected_version,
        ).values(version=Profile.version + 1, data={
            **data, "achievements_unclaimed": waiting,
            "emeralds": data.get("emeralds", 0) + achievement["emeralds"],
        }).returning(Profile.user_id)
    )
    if changed.scalar_one_or_none() is None:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    await session.commit()
    await session.refresh(profile)
    return await profile_response(session, user, profile)


@router.post("/daily/{quest_id}/claim", response_model=ProfileResponse)
async def claim_daily(
    quest_id: str, body: BuyRequest, user: UserDep, session: SessionDep,
) -> ProfileResponse:
    content = get_content()
    rules = content.balance["daily"]
    day = game_day(utcnow(), rules)
    quest = next((item for item in pick_quests(day, content.category("daily"), rules)
                  if item["id"] == quest_id), None)
    if quest is None:
        raise ApiError(404, ErrorCode.not_found, "Сегодня такого задания нет")
    profile = await session.scalar(
        select(Profile).where(Profile.user_id == user.id).with_for_update()
    )
    if profile is None:
        raise ApiError(404, ErrorCode.not_found, "Профиль не найден")
    if profile.version != body.expected_version:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    data = profile.data or {}
    state = today_state(data, day)
    if quest_id in state["claimed"]:
        raise ApiError(409, ErrorCode.conflict, "Награда уже получена")
    if int(state["progress"].get(quest_id, 0)) < quest["goal"]:
        raise ApiError(409, ErrorCode.conflict, "Задание ещё не выполнено")
    state["claimed"].append(quest_id)
    changed = await session.execute(
        update(Profile).where(
            Profile.user_id == user.id, Profile.version == body.expected_version,
        ).values(version=Profile.version + 1, data={
            **data, "daily": state, "emeralds": data.get("emeralds", 0) + quest["emeralds"],
        }).returning(Profile.user_id)
    )
    if changed.scalar_one_or_none() is None:
        raise ApiError(409, ErrorCode.conflict, "Профиль изменился. Обновите данные")
    await session.commit()
    await session.refresh(profile)
    return await profile_response(session, user, profile)
