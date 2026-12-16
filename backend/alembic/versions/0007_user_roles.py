"""users.role (spec 4.9): viewer / editor / approver / admin replaces is_admin.

Existing users keep what they could do: admins → admin, everyone else → approver (the MVP let every user
edit and approve). Idempotent: a fresh install already has the column from db/schema.sql (0001).

Revision ID: 0007
"""
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
            CREATE TYPE user_role AS ENUM ('viewer', 'editor', 'approver', 'admin');
          END IF;
        END $$;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS role user_role NOT NULL DEFAULT 'editor';
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name = 'users' AND column_name = 'is_admin') THEN
            UPDATE users SET role = CASE WHEN is_admin THEN 'admin'::user_role ELSE 'approver'::user_role END;
            ALTER TABLE users DROP COLUMN is_admin;
          END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE users ADD COLUMN is_admin BOOLEAN NOT NULL DEFAULT FALSE;
        UPDATE users SET is_admin = (role = 'admin');
        ALTER TABLE users DROP COLUMN role;
        DROP TYPE user_role;
    """)
