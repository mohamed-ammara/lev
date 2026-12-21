import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { list } from "./command-jobs.mjs";
import { page } from "./dashboard-page.mjs";

export const help = "dashboard";
const keys = ["started","updated","rows","written","tokens","turns","checkpoint_hits",
  "missing_usage","busy","workers","retries","failures","judged","reused"];

export function snapshot(rows) {
  return rows.map(job => {
    const row = {id:String(job.id), state:String(job.state)};
    for (const k of keys) row[k]=Number.isSafeInteger(job[k]) && job[k]>=0 ? job[k] : 0;
    if (row.state!=="running") row.busy=0;
    return row;
  });
}

export async function serve(read=list) {
  const path = "/"+randomUUID()+"/";
  const server = createServer(async (req,res)=>{
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("X-Content-Type-Options","nosniff");
    if (req.method!=="GET" || req.headers.host!==host ||
        (req.headers.origin && req.headers.origin!=="http://"+host) ||
        ![path,path+"jobs"].includes(req.url)) {
      res.writeHead(404).end();
      return;
    }
    if (req.url===path) {
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"}).end(page);
      return;
    }
    try {
      const body = JSON.stringify(snapshot(await read()));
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
