# Security Policy

Use GitHub's [private vulnerability reporting](https://github.com/Agentplat/agentplat/security/advisories/new)
to report a suspected vulnerability in AgentPlat or a published AgentPlat
package. Keep report details and supporting material out of public issues and
discussions.

The project owner, `@douglas-grishen`, is responsible for triage and
coordinated disclosure. There are no published acknowledgment or update
targets.

Fixes target the current 1.x release under the [maintenance policy](docs/stability.md).
Prepare the affected package and version, a short impact summary and a minimal
synthetic example for private triage. Remove credentials, customer data and
unnecessary attachments. Coordinate remediation and disclosure timing with the
maintainer handling the case.

The [intake and disclosure runbook](docs/security/private-intake-runbook.md)
describes how to verify intake and rehearse the response.

The design-stage threat boundaries and required verification for Agent Mesh are
documented in
[`docs/security/agent-mesh-threat-model.md`](./docs/security/agent-mesh-threat-model.md).

The npm package build, staged-publishing, provenance, approval and legacy-tag
cleanup boundary is documented in
[`docs/security/npm-release-security.md`](./docs/security/npm-release-security.md).
