"""answering quotes, stable part identity, password resets, open catalogue

Revision ID: 0002
Revises: 0001
"""
import sqlalchemy as sa
from alembic import op

revision = '0002'
down_revision = '0001'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('parts') as t:
        t.add_column(sa.Column('model_key', sa.String(40), nullable=False, server_default=''))
        t.add_column(sa.Column('model_name', sa.String(200), nullable=False, server_default=''))
        t.add_column(sa.Column('hidden', sa.Boolean(), nullable=False, server_default=sa.false()))
    op.execute("UPDATE parts SET model_key = part_no, model_name = name")
    # Until now "not for sale" was the only way to hide a part, so those stay hidden.
    op.execute("UPDATE parts SET hidden = NOT listed")

    with op.batch_alter_table('store_settings') as t:
        t.add_column(sa.Column('open_catalogue', sa.Boolean(), nullable=False, server_default=sa.false()))
        # Stores that already run keep the discounts that used to be built in.
        t.add_column(sa.Column('break1_qty', sa.Integer(), nullable=False, server_default='10'))
        t.add_column(sa.Column('break1_off', sa.Float(), nullable=False, server_default='8'))
        t.add_column(sa.Column('break2_qty', sa.Integer(), nullable=False, server_default='50'))
        t.add_column(sa.Column('break2_off', sa.Float(), nullable=False, server_default='15'))
        t.alter_column('smtp_password', existing_type=sa.String(200), type_=sa.String(600), existing_nullable=False)

    with op.batch_alter_table('quotes') as t:
        t.add_column(sa.Column('delivery_cost', sa.Float(), nullable=False, server_default='0'))
        t.add_column(sa.Column('ship_by', sa.String(10), nullable=True))
        t.add_column(sa.Column('valid_until', sa.String(10), nullable=True))
        t.add_column(sa.Column('answered_at', sa.DateTime(timezone=True), nullable=True))
    # Quotes that were already marked "quoted" or closed show their prices as the answer.
    op.execute("UPDATE quotes SET answered_at = updated_at WHERE status IN ('quoted', 'won', 'lost')")

    with op.batch_alter_table('quote_lines') as t:
        t.alter_column('unit_price', existing_type=sa.Float(), nullable=True)
        t.alter_column('line_total', existing_type=sa.Float(), nullable=True)
        t.add_column(sa.Column('quoted_price', sa.Float(), nullable=True))

    op.create_table(
        'password_resets',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('token_hash', sa.String(64), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('used_at', sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index('ix_password_resets_token_hash', 'password_resets', ['token_hash'], unique=True)
    op.create_index('ix_password_resets_user_id', 'password_resets', ['user_id'])


def downgrade() -> None:
    op.drop_table('password_resets')
    op.execute("UPDATE quote_lines SET unit_price = COALESCE(unit_price, quoted_price, 0), line_total = COALESCE(line_total, 0)")
    with op.batch_alter_table('quote_lines') as t:
        t.drop_column('quoted_price')
        t.alter_column('unit_price', existing_type=sa.Float(), nullable=False)
        t.alter_column('line_total', existing_type=sa.Float(), nullable=False)
    with op.batch_alter_table('quotes') as t:
        for c in ('answered_at', 'valid_until', 'ship_by', 'delivery_cost'):
            t.drop_column(c)
    with op.batch_alter_table('store_settings') as t:
        for c in ('break2_off', 'break2_qty', 'break1_off', 'break1_qty', 'open_catalogue'):
            t.drop_column(c)
    with op.batch_alter_table('parts') as t:
        for c in ('hidden', 'model_name', 'model_key'):
            t.drop_column(c)
