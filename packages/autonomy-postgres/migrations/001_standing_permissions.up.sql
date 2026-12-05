CREATE TABLE __AGENTPLAT_SCHEMA__.autonomy_standing_permissions (
  tenant_id text NOT NULL,
  agent_id text NOT NULL,
  owner_id text NOT NULL,
  state jsonb NOT NULL,
  state_digest text NOT NULL,
  PRIMARY KEY (tenant_id, agent_id, owner_id),
  CHECK (jsonb_typeof(state) = 'object')
);
