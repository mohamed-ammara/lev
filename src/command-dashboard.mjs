import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { list } from "./command-jobs.mjs";
import { page } from "./dashboard-page.mjs";
import { activeCalls, usageReader } from "./dashboard-usage.mjs";
import { reportReader } from "./command-benchmarks.mjs";

export const help = "dashboard";
const keys = ["started","updated","rows","written","tokens","turns","checkpoint_hits",
  "missing_usage","busy","workers","retries","failures","judged"];
const states=new Set(["created","queued","running","paused","interrupted","completed","cancelled","failed"]);
const count=value=>Number.isSafeInteger(value) && value>=0;

export function snapshot(rows) {
  return rows.map(job => {
    const row = {
      id:typeof job.id==="string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.id) ? job.id : "unknown",
      state:states.has(job.state) ? job.state : "unknown",
    };
    for (const k of keys) row[k]=count(job[k]) ? job[k] : 0;
    if (!["running","paused"].includes(row.state)) row.busy=0;
    // An interrupted runner may not have recorded its last turn.
    row.incomplete=row.missing_usage>0 || row.state==="interrupted" || job.usage_uncertain===true ||
      (!["created","queued"].includes(row.state) &&
        (!count(job.tokens) || !count(job.missing_usage) || !count(job.turns)));
    return row;
  });
}

export async function serve(read=list, dir) {
  const path = "/"+randomUUID()+"/";
  const usage = usageReader(dir?.history);
  const benchmarks = reportReader(dir?.benchmarks);
  async function overview() {
    const sections = await Promise.allSettled([
      Promise.resolve().then(read).then(snapshot), usage(), activeCalls(dir?.active), benchmarks(),
    ]);
    return Object.fromEntries(["jobs","usage","active","benchmarks"].map((key,i) =>
      [key, sections[i].status === "fulfilled" ? sections[i].value : null]));
  }
  const server = createServer(async (req,res)=>{
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("X-Content-Type-Options","nosniff");
    if (req.method!=="GET" || req.headers.host!==host ||
        (req.headers.origin && req.headers.origin!=="http://"+host) ||
        ![path,path+"jobs",path+"overview"].includes(req.url)) {
      res.writeHead(404).end();
      return;
    }
    if (req.url===path) {
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"}).end(page);
      return;
    }
    try {
      const body = JSON.stringify(req.url===path+"jobs" ? snapshot(await read()) : await overview());
      res.writeHead(200,{"Content-Type":"application/json"}).end(body);
    } catch { res.writeHead(503).end(); }
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const host="127.0.0.1:"+server.address().port;
  return {server,url:"http://"+host+path};
}

export async function run(args) {
  if (args.length) throw Error(help);
  const {server,url}=await serve();
  console.log(url);
  const stop = () => server.close();
  process.once("SIGINT",stop);
  process.once("SIGTERM",stop);
  await once(server,"close");
}
