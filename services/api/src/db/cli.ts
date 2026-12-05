import { closeDb, runMigrations } from './database.js';
import { seedSyntheticData } from './seed.js';

const cmd = process.argv[2] ?? 'migrate';

async function main() {
  if (cmd === 'migrate') {
    const applied = await runMigrations();
    console.log('Applied migrations:', applied);
  } else if (cmd === 'seed') {
    await runMigrations();
    const res = await seedSyntheticData();
    console.log('Seed result:', res);
  } else {
    console.error(`Unknown db cli command: ${cmd}`);
    process.exitCode = 1;
  }
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
