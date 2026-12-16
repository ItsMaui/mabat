"""The general order template (spec 4.3, MVP: one template). Admins edit its fields in settings.

Revision ID: 0005
"""
import json

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

# frozen copy of app/orders.py: GENERAL_TEMPLATE at the time of this migration
SCHEMA = {
    "fields": [
        {"key": "classification", "label": "סיווג", "type": "select", "required": True, "banner": True,
         "options": ["בלמ\"ס", "שמור", "סודי", "סודי ביותר"]},
        {"key": "date", "label": "תאריך", "type": "date", "required": True},
        {"key": "reference", "label": "סימוכין", "type": "text"},
        {"key": "issuer", "label": "גורם מוציא", "type": "text", "required": True},
        {"key": "situation", "label": "מצב", "type": "section"},
        {"key": "mission", "label": "משימה", "type": "section", "required": True},
        {"key": "execution", "label": "ביצוע", "type": "section"},
        {"key": "logistics", "label": "מנהלה", "type": "section"},
        {"key": "command", "label": "פיקוד וקשר", "type": "section"},
        {"key": "distribution", "label": "תפוצה", "type": "textarea"},
        {"key": "signer", "label": "שם החותם", "type": "text"},
        {"key": "signer_role", "label": "תפקיד החותם", "type": "text"},
    ]
}


def upgrade() -> None:
    op.get_bind().execute(
        sa.text("INSERT INTO order_templates (name, schema) SELECT :n, CAST(:s AS jsonb) "
                "WHERE NOT EXISTS (SELECT 1 FROM order_templates)"),
        {"n": "פקודה כללית", "s": json.dumps(SCHEMA, ensure_ascii=False)})


def downgrade() -> None:
    op.execute("DELETE FROM order_templates WHERE name = 'פקודה כללית' "
               "AND NOT EXISTS (SELECT 1 FROM orders WHERE orders.template_id = order_templates.id)")
