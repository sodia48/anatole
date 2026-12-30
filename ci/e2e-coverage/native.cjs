'use strict';
// Native browser signals and real HTTPS loopback. No Internet probe, app, account or online override.
const { chromium, webkit, devices } = require('@playwright/test');
const { createServer } = require('node:https');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const profiles = [
  ['desktop-chromium', chromium, 'Desktop Chrome'],
  ['mobile-iphone-14', webkit, 'iPhone 14'],
  ['mobile-pixel-7', chromium, 'Pixel 7'],
];

function tls() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-native-'));
  const key = path.join(tmp, 'key.pem'), cert = path.join(tmp, 'cert.pem');
  const bin = process.platform === 'win32' ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe' : 'openssl';
  try {
    const r = spawnSync(bin, ['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,
      '-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1'],
      {stdio:'ignore', windowsHide:true, timeout:15000});
    if (r.status !== 0) throw Error('TLS setup failed');
    return {key:fs.readFileSync(key), cert:fs.readFileSync(cert)};
  } finally {
    for (const file of [key,cert]) if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(tmp);
  }
}

async function observe(page, phase, expectedEvents) {
  if (expectedEvents) {
    await page.waitForFunction(n=>window.probeEvents.length>=n, expectedEvents,
      {timeout:4000, polling:50}).catch(e=>{ if (e.name!=='TimeoutError') throw e; });
  }
  return page.evaluate(async key=>{
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),5000);
    const online = navigator.onLine;
    let result = 'unknown';
    try {
      const reply = await fetch('./'+key,{signal:controller.signal, cache:'no-store', credentials:'omit', redirect:'error'});
      result = reply.status===200 && (await reply.text())==='ok-'+key ? 'ok' : 'wrong-content';
    } catch (e) {
      result = controller.signal.aborted ? 'timeout' : e.name==='TypeError' ? 'network-error' : 'unexpected';
    } finally { clearTimeout(timer); }
    return {phase:key, online, after:navigator.onLine, events:window.probeEvents.slice(), result};
  }, phase);
}

async function main() {
  const hits = [], logs = [];
  let rejected = 0;
  const routes = new Set(profiles.flatMap(([profile]) =>
    ['document','initial','disconnected','restored'].map(k=>'/'+profile+'/'+k)));
  const fixture = createServer(tls(),(req,res)=>{
    if (req.method!=='GET' || req.headers.host!==fixture.authority ||
        req.socket.remoteAddress!=='127.0.0.1' || !routes.has(req.url)) {
      rejected++; res.writeHead(403); res.end(); return;
    }
    hits.push(req.url);
    const key = req.url.split('/').pop();
    res.writeHead(200, {'Content-Type': key==='document'?'text/html; charset=utf-8':'text/plain',
      'Cache-Control':'no-store', Connection:'close',
      'Content-Security-Policy':"default-src 'none'; connect-src 'self'; img-src data:; base-uri 'none'"});
    res.end(key==='document'?'<!doctype html><link rel="icon" href="data:,"><title>Local probe</title>':'ok-'+key);
  });
  await new Promise((resolve,reject)=>fixture.once('error',reject).listen(0,'127.0.0.1',resolve));
  fixture.authority = '127.0.0.1:'+fixture.address().port;
  const origin = 'https://'+fixture.authority;
  try {
    for (const [profile,engine,device] of profiles) {
      const result = {profile, engine:engine.name(), phases:[], blocked:0};
      logs.push(result);
      const browser = await engine.launch({headless:true,timeout:20000});
      try {
        result.version=browser.version();
        const ctx=await browser.newContext({...devices[device],ignoreHTTPSErrors:true,serviceWorkers:'block',locale:'fr-CA'});
        const base='/'+profile+'/';
        await ctx.route('**/*', route=>{
          const req=route.request(), url=new URL(req.url());
          if (req.method()==='GET' && url.origin===origin && url.pathname.startsWith(base) &&
              routes.has(url.pathname) && !url.search && !url.username && !url.password)
            return route.continue();
          result.blocked++;
          return route.abort('blockedbyclient');
        });
        await ctx.routeWebSocket('**/*', socket=>{result.blocked++;return socket.close();});
        const page=await ctx.newPage();
        const response=await page.goto(origin+base+'document',{waitUntil:'load',timeout:10000});
        assert.equal(response.status(),200);
        await page.evaluate(()=>{
          window.probeEvents=[];
          for(const name of ['offline','online'])
            window.addEventListener(name, e=>window.probeEvents.push([e.type,navigator.onLine,e.isTrusted]));
        });
        result.phases.push(await observe(page,'initial',0));
        await ctx.setOffline(true);
        result.phases.push(await observe(page,'disconnected',1));
        await ctx.setOffline(false);
        result.phases.push(await observe(page,'restored',2));
        await ctx.close();
      } finally { await browser.close(); }
    }
  } finally {
    fixture.closeAllConnections();
    await new Promise(resolve=>fixture.close(resolve));
    console.log(JSON.stringify({protocol:1,platform:process.platform,loopback:'https',logs,hits,rejected}));
  }
  assert.equal(rejected,0);
  assert.deepEqual(hits,profiles.flatMap(([name])=>['document','initial','restored'].map(k=>'/'+name+'/'+k)));
  const events=[['offline',false,true],['online',true,true]];
  assert.equal(logs.length,profiles.length);
  for (const r of logs) {
    assert.equal(r.blocked,0);
    assert.deepEqual(r.phases,[
      {phase:'initial',online:true,after:true,events:[],result:'ok'},
      {phase:'disconnected',online:false,after:false,events:events.slice(0,1),result:'network-error'},
      {phase:'restored',online:true,after:true,events,result:'ok'},
    ]);
  }
}
main().catch(e=>{console.error('Native connectivity gate failed:',e.name);process.exitCode=1;});
