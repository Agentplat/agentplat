import { readFile, writeFile } from "node:fs/promises";
import {
  roomMigrationFileStem,
  roomMigrationLedgers,
  roomMigrationVersion,
} from "../dist/migration-inventory.js";

export const migrationGuide = new URL(
  "../../../docs/agent-rooms-postgres-migration.md",
  import.meta.url,
);

export function renderMigrationGuide(guide) {
  const main = roomMigrationLedgers.rooms;
  const sections = [
    `The main Room ledger is \`${main.applicationId}\`.`,
    "",
    "| Version | Migration |\n| --- | --- |",
    ...main.entries.map(
      (entry) =>
        `| ${String(roomMigrationVersion(entry)).padStart(3, "0")} | \`${entry.name}\` |`,
    ),
    "",
    "### Opt-in migration ledgers",
    "",
    "| Capability | Application ID | Version | Migration |",
    "| --- | --- | --- | --- |",
    ...Object.entries(roomMigrationLedgers).flatMap(([key, ledger]) =>
      key === "rooms"
        ? []
        : ledger.entries.map(
            (entry) =>
              `| \`${key}\` | \`${ledger.applicationId}\` | ${roomMigrationVersion(entry)} | \`${"up" in entry ? entry.name : roomMigrationFileStem(entry)}\` |`,
          ),
    ),
  ];
  const start = "<!-- BEGIN GENERATED MIGRATION INVENTORY -->";
  const end = "<!-- END GENERATED MIGRATION INVENTORY -->";
  const before = guide.indexOf(start);
  const after = guide.indexOf(end);
  if (before === -1 || after < before) {
    throw new Error(
      "Migration guide inventory markers are missing or out of order",
    );
  }
  return (
    guide.slice(0, before) +
    [start, "", ...sections, "", end].join("\n") +
    guide.slice(after + end.length)
  );
}

if (process.argv[2] === "--write") {
  const guide = await readFile(migrationGuide, "utf8");
  await writeFile(migrationGuide, renderMigrationGuide(guide));
}
