CREATE TABLE __AGENTPLAT_SCHEMA__.agent_room_operational_scopes (
  tenant_id text NOT NULL,
  room_id text NOT NULL,
  first_sequence bigint NOT NULL,
  last_sequence bigint NOT NULL,
  PRIMARY KEY (tenant_id, room_id)
);

ALTER TABLE __AGENTPLAT_SCHEMA__.agent_room_projection_checkpoints
  ADD COLUMN discovery_sequence bigint;

CREATE INDEX room_plans_materialized_references_idx
  ON __AGENTPLAT_SCHEMA__.room_plans
  USING gin (jsonb_path_query_array(state, '$.materialized.*') jsonb_path_ops)
  WHERE status IN ('active', 'waiting_for_human', 'materializing');

-- Drain existing outbox writers before backfilling and switching allocation.
ALTER TABLE __AGENTPLAT_SCHEMA__.agent_room_operational_events
  ALTER COLUMN sequence DROP DEFAULT;

INSERT INTO __AGENTPLAT_SCHEMA__.agent_room_operational_scopes
  (tenant_id, room_id, first_sequence, last_sequence)
SELECT tenant_id, room_id, min(sequence), max(sequence)
FROM __AGENTPLAT_SCHEMA__.agent_room_operational_events
GROUP BY tenant_id, room_id;

CREATE FUNCTION __AGENTPLAT_SCHEMA__.agentplat_assign_room_operational_sequence()
RETURNS trigger AS $$
BEGIN
  -- Serialize same-scope writers before allocating a sequence. The lock
  -- survives until commit/rollback, while other scopes can keep writing.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array(TG_TABLE_SCHEMA, NEW.tenant_id, NEW.room_id)::text, 0));
  NEW.sequence := nextval('__AGENTPLAT_SCHEMA__.agent_room_operational_events_sequence_seq');
  INSERT INTO __AGENTPLAT_SCHEMA__.agent_room_operational_scopes
    (tenant_id, room_id, first_sequence, last_sequence)
  VALUES (NEW.tenant_id, NEW.room_id, NEW.sequence, NEW.sequence)
  ON CONFLICT (tenant_id, room_id) DO UPDATE SET last_sequence = EXCLUDED.last_sequence;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER agent_room_operational_sequence
BEFORE INSERT ON __AGENTPLAT_SCHEMA__.agent_room_operational_events
FOR EACH ROW EXECUTE FUNCTION __AGENTPLAT_SCHEMA__.agentplat_assign_room_operational_sequence();
