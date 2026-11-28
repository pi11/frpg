"""Fewer slots: refund the second weapon rack and the second heavy mount.

The shelter upgrades weapon_rack and heavy_mount now have one level each (content 0.2.5).
Profiles that bought a second level keep the first one and get back the emeralds paid for the
second at the old prices: 16 for the rack (8 × 2) and 40 for the mount (20 × 2).

Revision ID: 0010_fewer_slots
Revises: 0009_changelog_posts
"""

from alembic import op

revision: str = "0010_fewer_slots"
down_revision: str | None = "0009_changelog_posts"
branch_labels: str | None = None
depends_on: str | None = None

REFUNDS = {"weapon_rack": 16, "heavy_mount": 40}


def upgrade() -> None:
    for upgrade_id, emeralds in REFUNDS.items():
        op.execute(f"""
            UPDATE profiles SET
                data = jsonb_set(
                    jsonb_set(data, '{{upgrades,{upgrade_id}}}', '1'::jsonb),
                    '{{emeralds}}',
                    to_jsonb(COALESCE((data->>'emeralds')::int, 0) + {emeralds})
                ),
                version = version + 1
            WHERE (data->'upgrades'->>'{upgrade_id}')::int >= 2
        """)


def downgrade() -> None:
    # The refund is not taken back: the emeralds may already be spent.
    pass
