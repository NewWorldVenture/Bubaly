import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const root='supabase/migrations';
const ledgerPath=process.argv[2];
const ledger=ledgerPath?JSON.parse(fs.readFileSync(ledgerPath,'utf8')):null;
if(ledger && (!Array.isArray(ledger)||ledger.length!==193||new Set(ledger.map(r=>r.version)).size!==193))throw Error('Expected exact 193 unique production ledger records');
const known=new Set(ledger?.map(r=>r.version));
const migrations=fs.readdirSync(root).filter(n=>n.endsWith('.sql')).sort().map(filename=>{
 const sql=fs.readFileSync(path.join(root,filename));const text=sql.toString();
 return {filename,version:filename.split('_')[0],sha256:crypto.createHash('sha256').update(sql).digest('hex'),
 newAgainstProduction:ledger?!known.has(filename.split('_')[0]):null,
 reviewFlags:[...text.matchAll(/\b(DROP\s+(?:TABLE|COLUMN|POLICY|TRIGGER|FUNCTION)|TRUNCATE|DELETE\s+FROM|ALTER\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX(?!\s+CONCURRENTLY)|CREATE\s+ROLE|GRANT|REVOKE|SECURITY\s+DEFINER)\b/gi)].map(m=>({statement:m[0].toUpperCase(),line:text.slice(0,m.index).split('\n').length}))};
});
console.log(JSON.stringify({status:ledger?'compared':'BLOCKED_MISSING_EXACT_193_RECORD_LEDGER',ordering:'lexical filenames; not authorization to apply',ledgerSha256:ledgerPath?crypto.createHash('sha256').update(fs.readFileSync(ledgerPath)).digest('hex'):null,migrations},null,2));
