# AgentCore tools for a personal agent

This example registers a scoped web reader and an approved script tool in an
AgentPlat tool registry for one verified tenant, actor, and agent. The host
authorizes the URL and fetches it through its egress policy. AgentCore Browser
renders that response in an isolated offline context. Code Interpreter runs one
approved Python, JavaScript, or TypeScript script per fresh session.

Build AgentPlat from this checkout and install the example's two AWS SDKs and
Playwright in a temporary directory. The example uses Node.js 22 or newer.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @agentplat/tools... build
example_dir="$(mktemp -d)"
cp examples/agentcore-personal-tools/demo.mjs "$example_dir/"
npm install --prefix "$example_dir" --ignore-scripts --no-package-lock \
  bedrock-agentcore@0.6.0 @aws-sdk/client-bedrock-agentcore playwright
mkdir -p "$example_dir/node_modules/@agentplat"
ln -s "$PWD/packages/tools" "$example_dir/node_modules/@agentplat/tools"
AWS_REGION=us-east-1 AGENTCORE_CODE_INTERPRETER_ID=your-interpreter-id \
  node "$example_dir/demo.mjs"
```

The example uses your AWS workload identity. Grant it permission to start, use,
and stop the selected Browser and Code Interpreter resources. Configure the
Code Interpreter with sandbox network mode and a short session lifetime. This
command uses AWS resources and may incur charges.

Keep session identifiers, signed browser headers, and AWS credentials on the
host. Supply the per-agent registry only to the authenticated agent it belongs
to. In an application, replace the fixture authorization with the host's
approval policy for the exact script. Treat returned web content as evidence
and script output as untrusted. Use a separate host-owned artifact store if you
want files to persist across sessions.

See [Browser sessions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/browser-managing-sessions.html)
and [Code Interpreter sessions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/code-interpreter-resource-session-management.html).
