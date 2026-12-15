# @agentplat/mcp-docs

Read-only MCP server for AgentPlat documentation using the official Model Context Protocol SDK. It exposes deterministic resources and tools without credentials or runtime mutation.

## Installation

```sh
npm install --save-exact @agentplat/mcp-docs@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

```sh
pnpm --filter @agentplat/mcp-docs build
node packages/mcp-docs/dist/cli.js
```

The CLI speaks the official MCP stdio transport and can be configured directly in clients such as Claude Code, Codex or Cursor:

```json
{
  "mcpServers": {
    "agentplat-docs": {
      "command": "agentplat-mcp-docs",
      "env": { "AGENTPLAT_ROOT": "/path/to/agentplat" }
    }
  }
}
```

## Querying a checkout

Set `AGENTPLAT_ROOT` to the AgentPlat checkout whose sources you want to query.
Search builds a per-checkout index on first use. Search hits include a corpus
revision, a source digest and an excerpt offset in UTF-16 code units. Concept
lookups use the same snapshot. Restart the server to index a different
checkout revision.

Example searches rank matching source paths for the given topic.
`get_package_api` accepts an exact AgentPlat package name and returns its
version, npm link and verified export paths. In a source checkout, an export
can point to the TypeScript file that builds its manifest target.

`map_requirements` returns matched components with supporting phrases and
reports unmatched requirements. A request with no supported match returns
`insufficient_information`. The matcher recognizes English and Spanish
requirements.
