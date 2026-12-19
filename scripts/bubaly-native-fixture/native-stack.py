import os,sys,json,secrets,subprocess,pathlib,time,hashlib,base64,hmac,shutil,socket,urllib.request,threading
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
R=pathlib.Path(os.environ['BUBALY_NATIVE_RUNTIME_ROOT']); STATE=R/'e2e'; STATE.mkdir(mode=0o700,exist_ok=True)
APP=pathlib.Path(os.environ['BUBALY_APP_ROOT']); BOT=pathlib.Path(os.environ['BUBALY_BOT_ROOT']); NODE=shutil.which('node')
LOG=STATE/'logs';LOG.mkdir(mode=0o700,exist_ok=True)
config_path=STATE/'private.json'
if config_path.exists(): cfg=json.loads(config_path.read_text())
else:
 cfg={'admin15':secrets.token_hex(32),'admin18':secrets.token_hex(32),'dbPassword':secrets.token_hex(32),'runtimePassword':secrets.token_hex(32),'lifecyclePassword':secrets.token_hex(32),'jwtSecret':secrets.token_hex(32),'authSecret':secrets.token_hex(32),'encryption':secrets.token_hex(32),'controlSecret':secrets.token_hex(32)}
 def jwt(role):
  def enc(v):return base64.urlsafe_b64encode(json.dumps(v,separators=(',',':')).encode()).rstrip(b'=')
  payload=enc({'alg':'HS256','typ':'JWT'})+b'.'+enc({'iss':'supabase-local','role':role,'iat':int(time.time()),'exp':int(time.time())+86400})
  return (payload+b'.'+base64.urlsafe_b64encode(hmac.new(cfg['jwtSecret'].encode(),payload,hashlib.sha256).digest()).rstrip(b'=')).decode()
 cfg['anonKey']=jwt('anon');cfg['serviceKey']=jwt('service_role')
 pair=json.loads(subprocess.check_output([NODE,'-e',"const c=require('node:crypto');const k=c.generateKeyPairSync('ed25519');console.log(JSON.stringify({privateKey:k.privateKey.export({type:'pkcs8',format:'pem'}).toString(),publicKey:k.publicKey.export({type:'spki',format:'pem'}).toString()}))"],text=True));cfg.update(pair)
 config_path.write_text(json.dumps(cfg));config_path.chmod(0o600)
children={};handles=[]
def phase(s):print(s,flush=True)
def run(cmd,env=None,input=None,name='command',cwd=None):
 result=subprocess.run(list(map(str,cmd)),env={**os.environ,**(env or {})},input=input,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,cwd=cwd)
 (LOG/(name+'.log')).write_text(result.stdout)
 if result.returncode: raise RuntimeError(name+' failed ('+str(result.returncode)+'); private log retained')
 return result.stdout

def spawn(name,cmd,env=None,cwd=None):
 f=open(LOG/(name+'.log'),'a');handles.append(f)
 children[name]=subprocess.Popen(list(map(str,cmd)),env={**os.environ,**(env or {})},stdout=f,stderr=subprocess.STDOUT,cwd=cwd)
 return children[name]
def ready(url,name,timeout=90):
 start=time.time();last=''
 while time.time()-start<timeout:
  if name in children and children[name].poll() is not None: raise RuntimeError(name+' exited; private log retained')
  try:
   with urllib.request.urlopen(url,timeout=2) as response:
    if response.status<400:return
  except Exception as e:last=type(e).__name__
  time.sleep(.25)
 raise RuntimeError(name+' readiness timeout: '+last)

def pg_env(major,db='postgres',role=None,pw=None):
 return {'PGHOST':str(STATE/f's{major}'),'PGPORT':str(15400+major),'PGUSER':role or f'fixture_admin{major}','PGPASSWORD':pw or cfg['admin'+str(major)],'PGDATABASE':db,'PSQLRC':'/dev/null'}
def sql(major,text,db='postgres'):
 return run([R/f'install/pg{major}/bin/psql','-X','-qAt','-v','ON_ERROR_STOP=1'],env=pg_env(major,db),input=text,name='sql-'+str(major))
def url(major,role,pw,db):
 from urllib.parse import urlencode
 return 'postgresql://'+role+':'+pw+'@localhost:'+str(15400+major)+'/'+db+'?'+urlencode({'host':str(STATE/f's{major}'),'sslmode':'disable'})

def pg_start(major):
 b=R/f'install/pg{major}/bin';data=STATE/f'd{major}';sock=STATE/f's{major}';sock.mkdir(mode=0o700,exist_ok=True)
 if not (data/'PG_VERSION').exists():
  password=STATE/f'admin{major}.password';password.write_text(cfg['admin'+str(major)]+'\n');password.chmod(0o600)
  run([b/'initdb','-D',data,'--username',f'fixture_admin{major}','--auth-local=scram-sha-256','--auth-host=scram-sha-256','--pwfile',password,'--no-instructions'],name=f'initdb{major}')
 spawn(f'pg{major}',[b/'postgres','-D',data,'-c',"listen_addresses=",'-c','unix_socket_directories='+str(sock),'-c','unix_socket_permissions=0700','-c','wal_level=logical','-p',str(15400+major)])
 for _ in range(120):
  if subprocess.run([b/'pg_isready','-h',sock,'-p',str(15400+major)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:break
  time.sleep(.25)
 identity=sql(major,'select version();')
 assert ('PostgreSQL 15.20' if major==15 else 'PostgreSQL 18.1') in identity
 phase(f'PostgreSQL {major} ready on private socket')

try:
 pg_start(15);pg_start(18)
 appdb='bubaly_acceptance_app';runtimedb='bubaly_acceptance_runtime'
 if sql(15,"select count(*) from pg_database where datname='"+appdb+"';").strip()=='0':sql(15,'CREATE DATABASE '+appdb+' TEMPLATE template0;')
 if sql(18,"select count(*) from pg_database where datname='"+runtimedb+"';").strip()=='0':sql(18,'CREATE DATABASE '+runtimedb+' TEMPLATE template0;')
 setup15=f"""
 DO $$ BEGIN CREATE ROLE postgres NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
 CREATE SCHEMA IF NOT EXISTS extensions;
 CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
 CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
 CREATE EXTENSION IF NOT EXISTS moddatetime WITH SCHEMA extensions;
 CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
 DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
 DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
 DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
 DO $$ BEGIN CREATE ROLE authenticator LOGIN NOINHERIT; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
 DO $$ BEGIN CREATE ROLE supabase_auth_admin LOGIN CREATEROLE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
 DO $$ BEGIN CREATE ROLE supabase_storage_admin LOGIN CREATEROLE BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
 ALTER ROLE authenticator PASSWORD '{cfg['dbPassword']}';
 ALTER ROLE supabase_auth_admin PASSWORD '{cfg['dbPassword']}';
 ALTER ROLE supabase_storage_admin PASSWORD '{cfg['dbPassword']}';
 GRANT anon,authenticated,service_role TO authenticator,supabase_storage_admin;
 CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION supabase_auth_admin;
 CREATE SCHEMA IF NOT EXISTS storage AUTHORIZATION supabase_storage_admin;
 GRANT USAGE ON SCHEMA extensions,public,auth,storage TO anon,authenticated,service_role,supabase_auth_admin,supabase_storage_admin;
 GRANT CREATE ON SCHEMA public TO supabase_storage_admin;
 ALTER ROLE supabase_auth_admin SET search_path=auth,public,extensions;
 CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
 CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.role',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role')::text $$;
 ALTER FUNCTION auth.uid() OWNER TO supabase_auth_admin;
 ALTER FUNCTION auth.role() OWNER TO supabase_auth_admin;
 GRANT EXECUTE ON FUNCTION auth.uid(),auth.role() TO anon,authenticated,service_role,supabase_storage_admin;
 """
 sql(15,setup15,appdb)
 comp=R/'components'
 spawn('mail',[comp/'mailpit','--listen','127.0.0.1:15425','--smtp','127.0.0.1:15426','--disable-version-check','--smtp-disable-rdns'])
 ready('http://127.0.0.1:15425/readyz','mail')
 authenv={'GOTRUE_API_HOST':'127.0.0.1','GOTRUE_API_PORT':'15499','API_EXTERNAL_URL':'http://127.0.0.1:55421/auth/v1','GOTRUE_SITE_URL':'http://localhost:3030','GOTRUE_URI_ALLOW_LIST':'http://localhost:3030/**','GOTRUE_DB_DRIVER':'postgres','GOTRUE_DB_DATABASE_URL':url(15,'supabase_auth_admin',cfg['dbPassword'],appdb),'GOTRUE_JWT_SECRET':cfg['jwtSecret'],'GOTRUE_JWT_ISSUER':'http://127.0.0.1:55421/auth/v1','GOTRUE_JWT_AUD':'authenticated','GOTRUE_JWT_DEFAULT_GROUP_NAME':'authenticated','GOTRUE_JWT_ADMIN_ROLES':'service_role','GOTRUE_DISABLE_SIGNUP':'false','GOTRUE_EXTERNAL_EMAIL_ENABLED':'true','GOTRUE_MAILER_AUTOCONFIRM':'false','GOTRUE_SMTP_HOST':'127.0.0.1','GOTRUE_SMTP_PORT':'15426','GOTRUE_SMTP_ADMIN_EMAIL':'no-reply@synthetic.test','GOTRUE_SMTP_SENDER_NAME':'Synthetic Bubaly','GOTRUE_MAILER_URLPATHS_CONFIRMATION':'/auth/v1/verify','GOTRUE_RATE_LIMIT_EMAIL_SENT':'100','GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION':'false'}
 spawn('auth',[comp/'auth'],authenv)
 ready('http://127.0.0.1:15499/health','auth')
 storageenv={'NODE_ENV':'production','SERVER_HOST':'127.0.0.1','SERVER_PORT':'15500','SERVER_ADMIN_PORT':'15501','ANON_KEY':cfg['anonKey'],'SERVICE_KEY':cfg['serviceKey'],'PGRST_JWT_SECRET':cfg['jwtSecret'],'POSTGREST_URL':'http://127.0.0.1:15431','DATABASE_URL':url(15,'supabase_storage_admin',cfg['dbPassword'],appdb),'DB_INSTALL_ROLES':'false','STORAGE_BACKEND':'file','FILE_STORAGE_BACKEND_PATH':str(STATE/'storage-data'),'TENANT_ID':'synthetic-local','REGION':'local','GLOBAL_S3_BUCKET':'synthetic-local','FILE_SIZE_LIMIT':'5242880','ENABLE_IMAGE_TRANSFORMATION':'false','VERSION':'1.106.5','QUEUE_ENABLED':'false'}
 spawn('storage',[comp/'storage-runtime/lib/ld-musl-x86_64.so.1','--library-path',str(comp/'storage-runtime/lib')+':'+str(comp/'storage-runtime/usr-lib'),comp/'storage-runtime/node','dist/start/server.js'],storageenv,cwd=comp/'storage')
 ready('http://127.0.0.1:15500/status','storage')
 phase('Normal GoTrue confirmation, Mailpit and private filesystem Storage ready')
 # Apply source SQL only to the owned new app database. Include the exact held
 # App Lock fixture already used by the verified native rehearsal.
 checkout=STATE/'schema';
 if not checkout.exists():
  (checkout/'docs').mkdir(parents=True);shutil.copytree(APP/'docs/audit',checkout/'docs/audit');shutil.copytree(APP/'supabase/migrations',checkout/'supabase/migrations');shutil.copyfile(APP/'supabase/SEED_ALL.sql',checkout/'supabase/SEED_ALL.sql')
  held='20261025234230_app_lock_credentials_are_server_private.sql';shutil.copyfile(APP/'supabase/reserved'/held,checkout/'supabase/migrations'/held)
 if sql(15,"select to_regclass('public.bubaly_runtime_operations') is not null;",appdb).strip()!='t':
  pg=pg_env(15,appdb);pg['PATH']=str(R/'install/pg15/bin')+':'+os.environ['PATH'];pg['ANCHOR_EMAIL']='bootstrap@synthetic.test'
  run(['bash','docs/audit/pg-bootstrap.sh'],env=pg,cwd=checkout,name='app-migrations')
 phase('Candidate application migrations applied against real Auth/Storage schemas')
 # Fixture transport passwords never inherit the source audit shim's placeholder.
 sql(15,f"ALTER ROLE authenticator PASSWORD '{cfg['dbPassword']}'; UPDATE storage.buckets SET public=false;",appdb)
 spawn('rest',[comp/'postgrest'],{'PGRST_DB_URI':url(15,'authenticator',cfg['dbPassword'],appdb),'PGRST_DB_SCHEMAS':'public,storage','PGRST_DB_ANON_ROLE':'anon','PGRST_JWT_SECRET':cfg['jwtSecret'],'PGRST_SERVER_HOST':'127.0.0.1','PGRST_SERVER_PORT':'15431','PGRST_ADMIN_SERVER_PORT':'15432'})
 ready('http://127.0.0.1:15432/ready','rest')
 # Fixed local gateway, no selectable destination or public listener.
 class Gateway(BaseHTTPRequestHandler):
  def handle_request(self):
   if self.command=='OPTIONS':
    self.send_response(204);self.send_header('Access-Control-Allow-Origin','http://localhost:3030');self.send_header('Access-Control-Allow-Methods','GET,POST,PUT,PATCH,DELETE,OPTIONS');self.send_header('Access-Control-Allow-Headers',self.headers.get('Access-Control-Request-Headers','content-type'));self.end_headers();return
   targets={'/auth/v1/':15499,'/rest/v1/':15431,'/storage/v1/':15500,'/mail/':15425}
   for prefix,port in targets.items():
    if self.path.startswith(prefix):
     import http.client
     raw=self.rfile.read(int(self.headers.get('content-length','0')))
     headers={k:v for k,v in self.headers.items() if k.lower() not in ['host','connection','content-length']}
     conn=http.client.HTTPConnection('127.0.0.1',port,timeout=30);conn.request(self.command,'/'+self.path[len(prefix):],body=raw,headers=headers)
     response=conn.getresponse();payload=response.read();self.send_response(response.status);self.send_header('Access-Control-Allow-Origin','http://localhost:3030')
     for k,v in response.getheaders():
      if k.lower() not in ['connection','content-length','transfer-encoding','access-control-allow-origin']:self.send_header(k,v)
     self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload);conn.close();return
   self.send_response(404);self.end_headers()
  do_HEAD=do_GET=do_POST=do_PUT=do_DELETE=do_PATCH=do_OPTIONS=handle_request
  def log_message(self,*args):pass
 gateway=ThreadingHTTPServer(('127.0.0.1',55421),Gateway);threading.Thread(target=gateway.serve_forever,daemon=True).start()
 cfg['runtimeAdminUrl']=url(18,'fixture_admin18',cfg['admin18'],runtimedb)
 cfg['runtimeUrl']=url(18,'fixture_runtime',cfg['runtimePassword'],runtimedb)
 cfg['lifecycleUrl']=url(18,'fixture_lifecycle',cfg['lifecyclePassword'],runtimedb)
 cfg['appDb']=appdb;cfg['runtimeDb']=runtimedb;cfg['appRoot']=str(APP);cfg['botRoot']=str(BOT);cfg['pg15Bin']=str(R/'install/pg15/bin');cfg['pg15Socket']=str(STATE/'s15');cfg['state']=str(STATE)
 cfg['appEnv']={'NODE_ENV':'development','NEXT_PUBLIC_SUPABASE_URL':'http://127.0.0.1:55421','NEXT_PUBLIC_SUPABASE_ANON_KEY':cfg['anonKey'],'SUPABASE_SERVICE_ROLE_KEY':cfg['serviceKey'],'AI_PROVIDER_STUB':'1','E2E_PROVIDER_STUB':'1','AI_PROVIDER_STUB_DIR':'tests/ai-eval/scripts','BOT_RUNTIME_ORIGIN':'http://127.0.0.1:3100','BOT_RUNTIME_KEY_ID':'synthetic-key','BOT_RUNTIME_PRIVATE_KEY':cfg['privateKey'],'NODE_OPTIONS':'--max-old-space-size=6144'}
 cfg['runtimeEnv']={'NODE_ENV':'development','DATABASE_URL':cfg['runtimeUrl'],'BOT_LIFECYCLE_DATABASE_URL':cfg['lifecycleUrl'],'BOT_APP_PUBLIC_KEYS':json.dumps({'synthetic-key':cfg['publicKey']}),'BETTER_AUTH_SECRET':cfg['authSecret'],'BETTER_AUTH_URL':'http://127.0.0.1:3100','WEB_ORIGIN':'http://localhost:3030','API_PORT':'3100','API_HOST':'127.0.0.1','API_URL':'http://127.0.0.1:3100','ENCRYPTION_KEY':cfg['encryption'],'CONTENT_ENCRYPTION':'off','SANDBOX_PROVIDER':'none','SCREEN_PROXY_SECRET':cfg.setdefault('screenProxySecret',secrets.token_hex(32)),'WAKEUP_DRIVER':'memory','AGENT_RUNTIME':'scripted','EMAIL_EMULATOR':'true','BILLING_EMULATOR':'false','SIGNUPS_ENABLED':'false','DATA_DIR':str(STATE/'runtime-data'),'NODE_OPTIONS':'--max-old-space-size=6144'}
 config_path.write_text(json.dumps(cfg));config_path.chmod(0o600)
 phase('Base private stack ready; waiting for application/runtime startup commands')
 # Keep this command session alive; the tool environment owns child lifetime.
 (STATE/'base-ready').write_text('ready\n')
 while True:
  for name,child in children.items():
   if child.poll() is not None:raise RuntimeError(name+' exited; private log retained')
  time.sleep(.5)
except Exception as error:
 phase('BLOCKED: '+str(error));sys.exitcode=1
finally:
 for child in children.values():
  if child.poll() is None:child.terminate()
 for child in children.values():
  try:child.wait(timeout=10)
  except subprocess.TimeoutExpired:child.kill()
