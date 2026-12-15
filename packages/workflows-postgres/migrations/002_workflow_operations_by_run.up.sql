CREATE INDEX workflow_operations_run_idx
  ON __AGENTPLAT_SCHEMA__.workflow_operations (tenant_id, run_id, operation_kind);
