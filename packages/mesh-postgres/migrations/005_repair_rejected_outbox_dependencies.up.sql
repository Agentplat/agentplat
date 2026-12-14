LOCK TABLE __AGENTPLAT_SCHEMA__.mesh_outbox IN SHARE ROW EXCLUSIVE MODE;

WITH RECURSIVE blocked(tenant_id, mesh_id, peer_id, instance_id, effect_id) AS (
  SELECT tenant_id, mesh_id, peer_id, instance_id, effect_id
    FROM __AGENTPLAT_SCHEMA__.mesh_outbox
   WHERE status = 'rejected'
  UNION
  SELECT child.tenant_id, child.mesh_id, child.peer_id, child.instance_id, child.effect_id
    FROM __AGENTPLAT_SCHEMA__.mesh_outbox AS child
    JOIN blocked AS parent
      ON (child.tenant_id, child.mesh_id, child.peer_id, child.instance_id,
          child.depends_on_effect_id) =
         (parent.tenant_id, parent.mesh_id, parent.peer_id, parent.instance_id,
          parent.effect_id)
)
UPDATE __AGENTPLAT_SCHEMA__.mesh_outbox AS outbox
   SET status = 'rejected',
       reason_code = 'dependency_rejected',
       settled_at = statement_timestamp(),
       claim_worker_id = NULL,
       claim_token = NULL,
       claim_expires_at = NULL
  FROM blocked
 WHERE (outbox.tenant_id, outbox.mesh_id, outbox.peer_id, outbox.instance_id,
        outbox.effect_id) =
       (blocked.tenant_id, blocked.mesh_id, blocked.peer_id, blocked.instance_id,
        blocked.effect_id)
   AND outbox.status IN ('pending', 'delivering');
