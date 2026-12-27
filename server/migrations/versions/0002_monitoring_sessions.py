from alembic import op
import sqlalchemy as sa

revision = "0002_monitoring_sessions"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None


def _inspector():
    return sa.inspect(op.get_bind())


def _table_names() -> set[str]:
    return set(_inspector().get_table_names())


def _column_names(table: str) -> set[str]:
    return {column["name"] for column in _inspector().get_columns(table)}


def _has_index(table: str, columns: list[str]) -> bool:
    wanted = set(columns)
    return any(set(index["column_names"]) == wanted for index in _inspector().get_indexes(table))


def _has_unique(table: str, columns: list[str]) -> bool:
    wanted = set(columns)
    inspector = _inspector()
    if any(set(constraint["column_names"]) == wanted for constraint in inspector.get_unique_constraints(table)):
        return True
    return any(set(index["column_names"]) == wanted and bool(index.get("unique")) for index in inspector.get_indexes(table))


def upgrade() -> None:
    if "monitoring_sessions" not in _table_names():
        op.create_table(
            "monitoring_sessions",
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("device_id", sa.String(length=128), nullable=False),
            sa.Column("session_id", sa.String(length=64), nullable=False),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="ongoing"),
            sa.Column("end_reason", sa.String(length=64), nullable=True),
            sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("received_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.ForeignKeyConstraint(["device_id"], ["devices.device_id"], name="fk_monitoring_sessions_device_id"),
            sa.PrimaryKeyConstraint("id", name="pk_monitoring_sessions"),
            sa.UniqueConstraint("device_id", "session_id", name="uq_monitoring_sessions_device_session"),
        )
    if not _has_index("monitoring_sessions", ["device_id"]):
        op.create_index("ix_monitoring_sessions_device_id", "monitoring_sessions", ["device_id"], unique=False)
    if not _has_index("monitoring_sessions", ["session_id"]):
        op.create_index("ix_monitoring_sessions_session_id", "monitoring_sessions", ["session_id"], unique=False)
    if not _has_index("monitoring_sessions", ["device_id", "updated_at"]):
        op.create_index("ix_monitoring_sessions_device_updated", "monitoring_sessions", ["device_id", "updated_at"], unique=False)


def downgrade() -> None:
    if "monitoring_sessions" in _table_names():
        op.drop_table("monitoring_sessions")
