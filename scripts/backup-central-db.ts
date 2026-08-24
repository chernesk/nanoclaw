/**
 * scripts/backup-central-db.ts — hot backup of the central DB via better-sqlite3's
 * backup() API (WAL-safe; unlike a raw `cp`, this can't catch v2.db mid-checkpoint).
 *
 * Usage:
 *   pnpm exec tsx scripts/backup-central-db.ts <dest-path>
 */
import path from 'node:path';
import Database from 'better-sqlite3';

const dest = process.argv[2];
if (!dest) {
  console.error('Usage: backup-central-db.ts <dest-path>');
  process.exit(1);
}

const src = path.join(process.cwd(), 'data', 'v2.db');
const db = new Database(src, { readonly: true });

db.backup(dest)
  .then(() => {
    db.close();
    console.log(`Central DB backed up to ${dest}`);
  })
  .catch((err: unknown) => {
    db.close();
    console.error('Central DB backup failed:', err);
    process.exit(1);
  });
