// One reporter for --list and runtime. No URLs, page text, headers, errors or raw bodies in the ledger.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const destination = process.env.PILOT_LOG;
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
function identity(t) {
  return {
    id: t.id, file: path.basename(t.location.file),
    project: t.parent.project().name,
    title: t.title,
  };
}
function evidence(result) {
  const entries = result.attachments.filter(a => a.name === 'settings-network');
  if (entries.length !== 1 || entries[0].contentType !== 'application/json') return null;
  const {body, path: filename} = entries[0];
  try {
    const bytes = body ?? fs.readFileSync(filename);
    if (bytes.length > 65536) return null;
    const items = JSON.parse(bytes);
    if (!Array.isArray(items)) return null;
    const activated = items.filter(x => x.phase === 'activation');
    const good = activated.filter(x => x.path === '/parametres' && x.origin === 'https://localhost:3000'
       && !x.failed && x.status >= 200 && x.status < 300);
    return {before: items.length - activated.length, after: activated.length, ok: good.length, sha: sha(bytes)};
  } catch {return null;}
}
module.exports = class Pilot {
  onBegin(config, suite) {
    const tests = suite.allTests().map(identity).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    if (process.env.PILOT_LIST) {
      fs.writeFileSync(process.env.PILOT_LIST, JSON.stringify(tests) + '\n', {flag:'wx'});
      return;
    }
    this.fd = fs.openSync(destination, 'wx');
    this.count = 0;
    this.write({event:'start', sha:process.env.PILOT_SHA, run:process.env.PILOT_RUN, plan:process.env.PILOT_HASH,
      group:Number(process.env.PILOT_GROUP), lane:process.env.PILOT_LANE, count:tests.length,
      ids:sha(tests.map(t=>t.id).join('\n')), workers:config.workers});
  }
  write(data) {
    fs.writeFileSync(this.fd, JSON.stringify(data)+'\n');
    fs.fsyncSync(this.fd);
  }
  onTestEnd(test, result) {
    const a = (result.annotations ?? test.annotations).filter(x => x.type === 'skip');
    this.write({event:'test', id:test.id, project:test.parent.project().name, status:result.status,
      retry:result.retry, expected:test.expectedStatus, ms:result.duration, annotations:a.map(x => x.description ?? null),
      network:evidence(result)});
    if (++this.count % 20 === 0 || !['passed','skipped'].includes(result.status)) {
      console.log('ledger', process.env.PILOT_GROUP, process.env.PILOT_LANE, this.count, test.id, result.status, result.retry);
    }
  }
  onEnd(result) {
    if (this.fd === undefined) return;
    this.write({event:'finish',status:result.status,count:this.count});
    fs.closeSync(this.fd);
  }
};
