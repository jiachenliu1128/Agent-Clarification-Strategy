import { groupResults } from '../src/results.js';
import { openStore } from '../server/storage.js';
import { mkdirSync, writeFileSync } from 'node:fs';
const store=openStore();
try {
 const rows=store.export();
 const path=`exports/results-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;
 mkdirSync('exports',{recursive:true,mode:0o700});
 writeFileSync(path,JSON.stringify(groupResults(rows),null,2),{mode:0o600});
 console.log(`Exported ${rows.length} scenario submissions to ${path}`);
} finally {store.close();}
