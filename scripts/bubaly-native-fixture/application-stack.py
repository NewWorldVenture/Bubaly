import os,sys,json,subprocess,pathlib,time,signal,urllib.request,threading,http.client
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
cfg_path=pathlib.Path(os.environ['BUBALY_INTEGRATION_FIXTURE']);cfg=json.loads(cfg_path.read_text());state=pathlib.Path(cfg['state']);logs=state/'logs';node=__import__('shutil').which('node')
family_file=state/'allowed-families.json'
if not family_file.exists():family_file.write_text('[]\n');family_file.chmod(0o600)
children={};logs_open=[];lock=threading.RLock();release=threading.Event();release.set();generation=0

def start(name,cmd,env,cwd):
 f=open(logs/(name+'.log'),'a');logs_open.append(f);children[name]=subprocess.Popen(cmd,env={**os.environ,**env},cwd=cwd,stdout=f,stderr=subprocess.STDOUT,start_new_session=True)
def stop(name):
 p=children.get(name)
 if p and p.poll() is None:
  os.killpg(p.pid,signal.SIGTERM)
  try:p.wait(timeout=25)
  except subprocess.TimeoutExpired:os.killpg(p.pid,signal.SIGKILL);p.wait()
def wait(url,name,seconds=180):
 for _ in range(seconds*4):
  if children[name].poll() is not None:raise RuntimeError(name+' exited; private log retained')
  try:
   with urllib.request.urlopen(url,timeout=2) as response:
    if response.status==200:return
  except:pass
  time.sleep(.25)
 raise RuntimeError(name+' readiness timeout')
def start_all():
 global generation
 families=','.join(json.loads(family_file.read_text()))
 r={**cfg['runtimeEnv'],'API_RUN_EXECUTION':'worker','WAKEUP_DRIVER':'graphile','PI_DEFAULT_PROVIDER':'scripted','PI_DEFAULT_MODEL':'scripted','BOT_BRIDGE_SYNTHETIC_FAMILIES':families,'GIT_SHA':subprocess.check_output(['git','rev-parse','HEAD'],cwd=cfg['botRoot'],text=True).strip()}
 w={k:v for k,v in r.items() if k not in ['BOT_APP_PUBLIC_KEYS','BOT_LIFECYCLE_DATABASE_URL']}
 a={**cfg['appEnv'],'BOT_RUNTIME_ORIGIN':'http://127.0.0.1:3110','BOT_BRIDGE_SYNTHETIC_FAMILIES':families,'NEXT_PUBLIC_APP_URL':'http://localhost:3030','BUBALY_BUILD_REVISION':subprocess.check_output(['git','rev-parse','HEAD'],cwd=cfg['appRoot'],text=True).strip()}
 start('runtime',[node,'--enable-source-maps','apps/api/dist/index.js'],r,cfg['botRoot'])
 wait('http://127.0.0.1:3100/health','runtime')
 start('worker',[node,'--enable-source-maps','apps/worker/dist/index.js'],w,cfg['botRoot'])
 start('web',[node,'node_modules/next/dist/bin/next','dev','--webpack','--hostname','127.0.0.1','--port','3030'],a,cfg['appRoot'])
 wait('http://localhost:3030/api/build-info','web')
 generation+=1;print('Application and native runtime/worker ready; generation',generation,flush=True)

class PeerProxy(BaseHTTPRequestHandler):
 def do_POST(self):self.forward()
 def do_GET(self):self.forward()
 def forward(self):
  data=self.rfile.read(int(self.headers.get('content-length','0')));conn=http.client.HTTPConnection('127.0.0.1',3100,timeout=40)
  headers={k:v for k,v in self.headers.items() if k.lower() not in ['host','connection','content-length']}
  conn.request(self.command,self.path,data,headers);r=conn.getresponse();payload=r.read()
  if self.path=='/bridge/v0.1/messages' and r.status==200:
   (state/'dispatch-observed').write_text('observed\n');release.wait(20)
  self.send_response(r.status)
  for k,v in r.getheaders():
   if k.lower() not in ['connection','content-length','transfer-encoding']:self.send_header(k,v)
  self.send_header('content-length',str(len(payload)));self.end_headers();self.wfile.write(payload);conn.close()
 def log_message(self,*args):pass
class Control(BaseHTTPRequestHandler):
 def do_GET(self):
  if self.path=='/ready':self.reply(200,{'ready':True,'generation':generation,'dispatchObserved':(state/'dispatch-observed').exists()});return
  self.reply(404,{})
 def do_POST(self):
  if self.headers.get('x-fixture-secret')!=cfg['controlSecret']:self.reply(403,{});return
  body=json.loads(self.rfile.read(int(self.headers.get('content-length','0'))) or '{}')
  if self.path=='/hold-dispatch':
   (state/'dispatch-observed').unlink(missing_ok=True);release.clear();self.reply(200,{'held':True});return
  if self.path=='/release-dispatch':release.set();self.reply(200,{'released':True});return
  if self.path=='/allow-family':
   family=body.get('familyId','')
   import re
   if not re.fullmatch('[a-f0-9-]{36}',family):self.reply(400,{});return
   pg={'PGHOST':str(state/'s15'),'PGPORT':'15415','PGUSER':'fixture_admin15','PGPASSWORD':cfg['admin15'],'PGDATABASE':cfg['appDb'],'PSQLRC':'/dev/null'}
   sql="select exists(select 1 from family_members m join auth.users u on u.id=m.user_id where m.family_id='"+family+"' and u.email like 'bbi-%@synthetic.test' and m.is_active);"
   check=subprocess.run([cfg['pg15Bin']+'/psql','-X','-qAt','-v','ON_ERROR_STOP=1'],input=sql,text=True,env={**os.environ,**pg},stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
   if check.returncode or check.stdout.strip()!='t':self.reply(403,{});return
   with lock:
    families=set(json.loads(family_file.read_text()));families.add(family);family_file.write_text(json.dumps(sorted(families)));family_file.chmod(0o600)
    for name in ['web','runtime','worker']:stop(name)
    start_all()
   self.reply(200,{'ready':True,'generation':generation});return
  self.reply(404,{})
 def reply(self,code,value):
  raw=json.dumps(value).encode();self.send_response(code);self.send_header('content-type','application/json');self.send_header('content-length',str(len(raw)));self.end_headers();self.wfile.write(raw)
 def log_message(self,*args):pass
try:
 proxy=ThreadingHTTPServer(('127.0.0.1',3110),PeerProxy);threading.Thread(target=proxy.serve_forever,daemon=True).start()
 start_all()
 control=ThreadingHTTPServer(('127.0.0.1',15470),Control);print('Private fixture control ready',flush=True);control.serve_forever()
except Exception as e:print('BLOCKED:',str(e),flush=True)
finally:
 release.set()
 for name in ['web','runtime','worker']:stop(name)
