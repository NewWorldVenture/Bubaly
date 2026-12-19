import { readFileSync,readdirSync,existsSync,writeFileSync } from 'node:fs';
import { createHash,randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
const config=JSON.parse(readFileSync(process.argv[2]!,'utf8'));
const require=createRequire(path.join(config.botRoot,'packages/db/package.json'));
const {Client}=require('pg');
const owner=new Client({connectionString:config.runtimeAdminUrl});
await owner.connect();
await owner.query(`CREATE TABLE IF NOT EXISTS public._prisma_migrations(id varchar(36) PRIMARY KEY,checksum varchar(64) NOT NULL,finished_at timestamptz,migration_name varchar(255) NOT NULL,logs text,rolled_back_at timestamptz,started_at timestamptz NOT NULL DEFAULT now(),applied_steps_count integer NOT NULL DEFAULT 0)`);
const root=path.join(config.botRoot,'packages/db/prisma/migrations');const applied=[];
for(const name of readdirSync(root).sort()){
 const file=path.join(root,name,'migration.sql');if(!existsSync(file))continue;
 const sql=readFileSync(file,'utf8');const checksum=createHash('sha256').update(sql).digest('hex');
 const prior=await owner.query('SELECT checksum FROM public._prisma_migrations WHERE migration_name=$1 AND finished_at IS NOT NULL',[name]);
 if(prior.rows.length){if(prior.rows[0].checksum!==checksum)throw Error('Applied fixture migration changed: '+name);continue;}
 try{await owner.query(sql);}catch(error){console.error('FAILED MIGRATION',name,String((error as Error).message));throw error;}
 await owner.query('INSERT INTO public._prisma_migrations(id,checksum,migration_name,finished_at,applied_steps_count) VALUES($1,$2,$3,now(),1)',[randomUUID(),checksum,name]);applied.push({name,sha256:checksum});
}
console.log('Runtime SQL migrations applied:',applied.length);
await owner.end();
const db=await import(path.join(config.botRoot,'packages/db/src/index.ts'));
const adapters=await import(path.join(config.botRoot,'packages/adapters/src/index.ts'));
await adapters.migrateJobQueue(config.runtimeAdminUrl);
await db.provisionRuntimeRole(config.runtimeAdminUrl,config.runtimeUrl);
await db.provisionPersonalLifecycleRole(config.runtimeAdminUrl,config.runtimeUrl,config.lifecycleUrl);
const client=db.createDb(config.runtimeUrl,{encryptContent:false});
await db.runAsSystem('synthetic fixture default offline model',()=>client.prisma.deploymentSettings.upsert({where:{id:'default'},create:{id:'default',defaultModelProvider:'scripted',defaultModelId:'scripted'},update:{defaultModelProvider:'scripted',defaultModelId:'scripted'}}));
const identity=await db.runAsSystem('fixture role attestation',()=>client.prisma.$queryRawUnsafe(`SELECT version(),current_user,rolcanlogin,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user`));
console.log(JSON.stringify(identity));await client.pool.end();
writeFileSync(path.join(config.state,'runtime-migration-attestation.json'),JSON.stringify({newlyApplied:applied,identity},null,2)+'\n');
