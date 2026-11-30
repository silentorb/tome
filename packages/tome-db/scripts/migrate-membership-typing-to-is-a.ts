#!/usr/bin/env bun
/**
 * Move a corpus's typing from generic set membership onto the core is-a relationship,
 * then rebuild the SQLite cache (skipped with --dry-run).
 *
 *   bun run scripts/migrate-membership-typing-to-is-a.ts [--dry-run] <contentDir>
 *   TOME_CONTENT_PATH=... bun run scripts/migrate-membership-typing-to-is-a.ts
 */
import { resolve } from "node:path";
import { migrateMembershipTypingToIsA } from "tome-flatfile/migrations/membership-typing-to-is-a";
import { defaultDbPathForContent } from "../src/content";
import { openContentGraph } from "../src/content/sync";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const target = args.find((arg) => !arg.startsWith("--")) ?? process.env.TOME_CONTENT_PATH;
if (!target) {
  console.error(
    "Usage: bun run scripts/migrate-membership-typing-to-is-a.ts [--dry-run] <contentDir>",
  );
  process.exit(1);
}
const contentDir = resolve(target);
console.log(`${dryRun ? "[dry run] " : ""}Moving typing onto core is-a in ${contentDir}`);

const report = migrateMembershipTypingToIsA(contentDir, { dryRun });
console.log(`  ${report.total} relationships examined`);
console.log(`  ${report.convertedToIsA} membership edges into type tables → is-a`);
console.log(`  ${report.addedIsABesideOrdered} bare is-a edges added beside ordered membership`);
console.log(`  ${report.convertedToMembership} corpus-local set edges → core membership`);
console.log(`  ${report.viewsUpdated} views switched to is-a`);
console.log(
  `  removed relationship types: ${report.removedRelationshipTypes.join(", ") || "(none)"}`,
);

if (dryRun) process.exit(0);

const dbPath = process.env.TOME_DB_PATH ?? defaultDbPathForContent(contentDir);
const { sync, cache } = await openContentGraph(contentDir, dbPath);
await sync.fullRebuild();
const counts = await cache.counts();
await cache.close();
console.log(`  OK: cache rebuilt at ${dbPath} (${counts.relationships} projections)`);
