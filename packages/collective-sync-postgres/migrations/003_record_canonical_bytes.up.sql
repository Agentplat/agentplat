ALTER TABLE __AGENTPLAT_SCHEMA__.collective_sync_records
  ADD COLUMN canonical_bytes integer CHECK (canonical_bytes BETWEEN 1 AND 1048576);
