# Build a personal agent with AgentCore tools

Give one authenticated agent a scoped web reader and a script tool. This example
pins AgentPlat 1.10.0 to reproduce the linked integration check and uses fixture
identities and synthetic inputs. For a new application, choose the current stable
cohort from [release channels](../release-channels.md). Your application supplies
authentication, a model, a user interface and policy.

## Run the published tools

Use Node.js 22.13 or later and an AWS identity with permission to start, use
and stop the selected AgentCore Browser and Code Interpreter. Configure the
interpreter for sandbox network access. The example opens short-lived AWS
sessions and can incur AWS charges.

```sh
mkdir personal-agent-demo
cd personal-agent-demo
npm init -y
npm install --save-exact --ignore-scripts @agentplat/tools@1.10.0 \
  bedrock-agentcore@0.6.0 @aws-sdk/client-bedrock-agentcore playwright
curl --fail --location --output demo.mjs \
  https://raw.githubusercontent.com/Agentplat/agentplat/cc1d9b741fe0de72a04bb7541dff7794de025998/examples/agentcore-personal-tools/demo.mjs
AWS_REGION=us-east-1 AGENTCORE_CODE_INTERPRETER_ID=aws.codeinterpreter.v1 \
  node demo.mjs
```

Expect `source_read` to return text from the granted example page and a
SHA-256 content digest. Expect `run_script` to return `42` from the approved
Python script. The tools close their sessions after use.

## Connect your own agent

- Give each verified tenant, owner and agent a dedicated tool registry. Use
  `ScopedSourceReader` to resolve current grants for opaque resource IDs.
- Use `createAgentCoreBrowserReadAdapter` with a host egress policy. The host
  fetches the granted URL and the remote Browser renders the HTML offline.
- Use `registerAgentCoreCodeTool` and authorize the exact script before opening
  a fresh interpreter. The tool supports Python, JavaScript and TypeScript
  and bounds the returned text. Keep AWS credentials and signed browser
  connection details on the host.
- Add [persistent memory](persistent-memory-consumer.md) or
  [owner-scoped artifacts](../../packages/artifacts/README.md) explicitly.
  Interpreter sessions are disposable. For shared work and approvals, add
  [Agent Rooms](persistent-collaboration.md).

See the [example source](../../examples/agentcore-personal-tools/demo.mjs)
and the [verified release](../releases/1.10.0-distribution.md) for the evidence
and scope of the integration.
