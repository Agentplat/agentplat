# Review a draft in an AgentPlat Agent Room

Copy the three files below into a new directory. Use Node.js 20.19.3 or later
with npm, and access to the public npm registry. The example uses the
published 1.12.0 packages with a locked dependency graph.

- [package.json](package.json)
- [package-lock.json](package-lock.json)
- [review.mjs](review.mjs)

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm start
```

The mock agent drafts a proposal. Enter `y` to approve it or press Enter to
reject it. The approval outcome is recorded against the draft version in
an in-memory Agent Room. The process prints the outcome and the Room ends
when the process exits. The demo makes no model calls and needs no account,
API key, database or repository build.

To repeat the review, run `npm start` again. The persistent collaboration
guide covers PostgreSQL, revision history and crash recovery.
