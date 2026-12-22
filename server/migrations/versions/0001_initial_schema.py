from alembic import op
import sqlalchemy as sa

revision = "0001_initial_schema"
down_revision = None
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
    return any(
        set(index["column_names"]) == wanted and bool(index.get("unique"))
        for index in inspector.get_indexes(table)
    )


def _create_devices_table() -> None:
    op.create_table(
        "devices",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("device_id", sa.String(length=128), nullable=False),
        sa.Column("device_name", sa.String(length=100), nullable=False, server_default=""),
        sa.Column("pc_group", sa.String(length=100), nullable=False, server_default=""),
        sa.Column("department", sa.String(length=100), nullable=False, server_default=""),
        sa.Column("location", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("token", sa.String(length=256), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("metadata_updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_devices"),
        sa.Index("ix_devices_device_id", "device_id", unique=False),
        sa.UniqueConstraint("device_id", name="uq_devices_device_id"),
        sa.UniqueConstraint("token", name="uq_devices_token"),
    )


def _create_measurements_table() -> None:
    op.create_table(
        "measurements",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("device_id", sa.String(length=128), nullable=False),
        sa.Column("record_uuid", sa.String(length=64), nullable=False),
        sa.Column("session_id", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("device_name", sa.String(length=100), nullable=False, server_default=""),
        sa.Column("pc_group", sa.String(length=100), nullable=False, server_default=""),
        sa.Column("department", sa.String(length=100), nullable=False, server_default=""),
        sa.Column("location", sa.String(length=160), nullable=False, server_default=""),
        sa.Column("timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("energy_joules", sa.Float(), nullable=False),
        sa.Column("interval_seconds", sa.Float(), nullable=False),
        sa.Column("energy_kwh", sa.Float(), nullable=False),
        sa.Column("power_watts", sa.Float(), nullable=False),
        sa.Column("carbon_emissions", sa.Float(), nullable=False),
        sa.Column("emission_factor", sa.Float(), nullable=False),
        sa.Column("sync_status", sa.String(length=32), nullable=False, server_default="synchronized"),
        sa.Column("record_kind", sa.String(length=32), nullable=False, server_default="interval"),
        sa.Column("raw_note", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["device_id"], ["devices.device_id"], name="fk_measurements_device_id"),
        sa.PrimaryKeyConstraint("id", name="pk_measurements"),
        sa.UniqueConstraint("device_id", "record_uuid", name="uq_measurement_device_record_uuid"),
    )


def _ensure_devices_schema(existing: bool) -> None:
    if not existing:
        _create_devices_table()
    else:
        columns = _column_names("devices")
        if "metadata_updated_at" not in columns:
            op.add_column("devices", sa.Column("metadata_updated_at", sa.DateTime(timezone=True), nullable=True))

    if not _has_unique("devices", ["device_id"]):
        with op.batch_alter_table("devices") as batch_op:
            batch_op.create_unique_constraint("uq_devices_device_id", ["device_id"])
    if not _has_unique("devices", ["token"]):
        with op.batch_alter_table("devices") as batch_op:
            batch_op.create_unique_constraint("uq_devices_token", ["token"])
    if not _has_index("devices", ["device_id"]):
        op.create_index("ix_devices_device_id", "devices", ["device_id"], unique=False)


def _ensure_measurements_schema(existing: bool) -> None:
    if not existing:
        _create_measurements_table()
    else:
        columns = _column_names("measurements")
        if "session_id" not in columns:
            op.add_column(
                "measurements",
                sa.Column("session_id", sa.String(length=64), nullable=False, server_default=""),
            )

    indexes = [
        ("ix_measurements_device_id", ["device_id"]),
        ("ix_measurements_timestamp", ["timestamp"]),
        ("ix_measurements_record_uuid", ["record_uuid"]),
        ("ix_measurements_session_id", ["session_id"]),
        ("ix_measurements_device_timestamp", ["device_id", "timestamp"]),
    ]
    for name, columns in indexes:
        if not _has_index("measurements", columns):
            op.create_index(name, "measurements", columns, unique=False)

    if not _has_unique("measurements", ["device_id", "record_uuid"]):
        with op.batch_alter_table("measurements") as batch_op:
            batch_op.create_unique_constraint("uq_measurement_device_record_uuid", ["device_id", "record_uuid"])


def upgrade() -> None:
    tables = _table_names()
    devices_existing = "devices" in tables
    measurements_existing = "measurements" in tables

    _ensure_devices_schema(devices_existing)
    _ensure_measurements_schema(measurements_existing)


def downgrade() -> None:
    tables = _table_names()
    if "measurements" in tables:
        op.drop_table("measurements")
    if "devices" in tables:
        op.drop_table("devices")
