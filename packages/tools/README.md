# @agentplat/tools

Tool contracts for governed agent execution.

## Installation

```sh
npm install --save-exact @agentplat/tools@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

This package defines tool schemas, credential requirements, invocation context, tool results, handlers and registries. It helps teams expose services to agents without losing policy, identity or audit boundaries.

`InMemoryToolRegistry` is included for local development, tests and single-process runtimes.

## Scoped source reads

Bind a `ScopedSourceReader` to the verified tenant, owner and agent from host
composition. Use a dedicated `ToolRegistry` for that agent and explicitly call
`registerSourceReadTool`. The tool accepts opaque source and resource IDs.
The host resolves the current grant for those IDs and that exact scope on each
read. The grant provides a trusted adapter and a target address. Keep that
address and any credentials inside the host and adapter.

The result pairs untrusted source text with the scope, source/resource IDs,
source kind, observation time and SHA-256 digest of the returned UTF-8 text.
IDs can be used to locate the original grant under the same authorization.
The observer hashes the returned text and does not sign or archive the upstream
document. The host can persist exact observations with its private artifacts.
Use a stable resource ID per address and a new ID if the target changes.

Use `createReadOnlyBrowserAdapter` with a browser driver that supports isolated
contexts and a host fetch implementation with controlled egress. This adapter
fetches one granted page via GET, rejects redirects, bounds UTF-8 text or HTML
and renders HTML in a fresh offline context with networking, downloads,
JavaScript and service workers disabled. The browser returns body text and
closes the context after each read. Keep recipient-specific credentials and
personal account reads in trusted connector adapters. The host owns grant
persistence, credential custody, HTTP egress policy and worker resource limits.
An adapter must honor its abort signal to stop work after a read deadline.

### Personal Gmail

`createGmailReadAdapter` supplies the connector for one granted Gmail message.
Use a host credential broker to manage OAuth consent, refresh and revocation.
The broker supplies the verified owner, agent, source and personal mailbox,
the agent's own mailbox address, and a token issued only for
`GMAIL_READ_ONLY_SCOPE`. The adapter verifies the account through the profile
endpoint before reading a message. It returns only the subject and snippet.
Use it as the adapter on a current scoped read grant, with the provider
message ID as its trusted target.

### AgentCore personal-agent tools

Give a verified agent access to scoped web reads and approved scripts with
`createAgentCoreBrowserReadAdapter` and `registerAgentCoreCodeTool`. The host
supplies AWS session factories and authorizes the destination or exact script.
The Browser renders a granted page offline. Code Interpreter receives only the
approved script and returns bounded text output. Each managed session is stopped
after use. See the [AgentCore example](../../examples/agentcore-personal-tools/).


## Invocation cancellation

Tool invocation contexts can carry a cooperative `signal` and an absolute
`deadlineAtMs` in Unix milliseconds. The runtime carries these controls into
tools obtained from its execution context. Scoped source reads and AgentCore
code execution honor the earlier of their own timeout and the supplied deadline.
A cancelled operation with an unknown external outcome can report
`effectStatus: "indeterminate"` for reconciliation by the execution owner.
