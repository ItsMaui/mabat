from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine

from app.config import settings

# app.serve keeps its own logging (log files) and turns this off
if context.config.config_file_name and context.config.attributes.get("configure_logger", True):
    fileConfig(context.config.config_file_name)


def run_migrations_online() -> None:
    engine = create_engine(settings.database_url)
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=None)
        with context.begin_transaction():
            context.run_migrations()


run_migrations_online()
