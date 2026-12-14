# Private security intake and disclosure

GitHub Private Vulnerability Reporting is enabled for AgentPlat.
`@douglas-grishen` owns intake, triage and coordinated disclosure. A fallback
route is deferred. Record reporter access requirements, responder access and
notification checks in a restricted operational record.

Approve measurable acknowledgment and progress update targets, the schedule
and time zone that apply, and the escalation path when either target is missed.
Record the supported release line using the [maintenance policy](../stability.md).
The maintainer handling the case owns triage and coordinated disclosure. The
integrator assigns an upgrade and mitigation owner for its deployment.

## Intake exercise

1. Assign a reporter and responder. Use a fictional package and incident
   identifier with no report payload attachments.
2. Confirm that the reporter can reach the GitHub form and that authorized
   responders can access the report. Check delivery of the notification.
   Record submission-to-acknowledgment and acknowledgment-to-first-update.
3. Rehearse triage, impact and version confirmation, remediation planning,
   reporter updates, agreement on disclosure timing and closure. Check that
   the public advisory draft contains only approved details.
4. Record timestamps, access check, disposition and owner sign-off. Keep the
   record private. Publish response targets in [the security policy](../../SECURITY.md)
   after approval.

The private rehearsal remains pending. Repeat it when the platform, access
policy, ownership or coverage changes. If a fallback is added, test it during
simulated GitHub unavailability and verify the handoff of a single case.
