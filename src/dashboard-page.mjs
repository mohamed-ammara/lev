export const page = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lev · Job monitor</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f5f2;color:#192e2b;font:15px system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{width:min(1220px,93%);margin:5vh auto}header,.row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header{border-bottom:1px solid #cfdad5;padding-bottom:18px}header b{font-size:22px;letter-spacing:-1px}small,#status{color:#46665b}h1{font-size:clamp(28px,4vw,48px);letter-spacing:-.045em;margin:38px 0 20px}
#cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:12px}
article,.table{border:1px solid #dce3e0;background:white;border-radius:14px;overflow:auto}
article{padding:19px}article:first-child{background:#123e34;color:white}article b{font-size:30px;display:block;margin-top:15px;letter-spacing:-1px}
.row{margin-top:26px}select{border:1px solid #cfdad5;border-radius:8px;padding:9px;background:white;color:inherit}
table{border-collapse:collapse;width:100%;white-space:nowrap;text-align:right}td,th{padding:15px 14px;border-bottom:1px solid #edf1ef}
th{font-weight:500;color:#46665b;font-size:13px}td:first-child,th:first-child,td:nth-child(2),th:nth-child(2){text-align:left}
td:first-child{font-family:monospace}td[data-state=running]{color:#09754e;font-weight:600}td[data-state=failed]{color:#b33123}
#empty{text-align:center;padding:32px;color:#46665b}p{line-height:1.6;color:#577169}h2{letter-spacing:-.04em}
</style>
<main><header><b>Lev / Local monitor</b><span id="status" role="status">Connecting…</span></header>
<h1>Pipeline activity</h1><section id="cards"></section>
<div class="row"><h2>Job history</h2><select aria-label="Filter jobs" id="filter"><option value="">All jobs</option><option>running</option><option>paused</option><option>completed</option><option>failed</option><option>cancelled</option><option>queued</option><option>interrupted</option></select></div>
<div class="table"><table><thead><tr><th>Job ID</th><th>State</th><th>Rows read</th><th>Written</th><th>Rows/s</th><th>Workers</th><th>Turns</th><th>Tokens</th><th>Retries</th><th>Failures</th><th>Updated</th></tr></thead><tbody></tbody></table>
<div id="empty">No jobs yet. Submit a workflow with <code>lev jobs submit flow.json</code>.</div></div>
<p>Totals cover the latest attempt of each retained job. An asterisk marks incomplete token data. Reuse counts judgments restored from checkpoints. Row counts update at chunk boundaries.</p></main>
<script>
const el=s=>document.querySelector(s),fmt=n=>n.toLocaleString(),node=(tag,text)=>{const x=document.createElement(tag);x.textContent=text;return x};
let jobs=[];
function render(){
 const sum=k=>jobs.reduce((s,j)=>s+j[k],0),reuse=sum("checkpoint_hits");
 const cards=el("#cards"),body=el("tbody");cards.replaceChildren();body.replaceChildren();
 for(const [title,value] of [["Running jobs",jobs.filter(j=>j.state==="running").length],["Active workers",sum("busy")],["Rows processed",sum("rows")],["Reported tokens",fmt(sum("tokens"))+(jobs.some(j=>j.incomplete)?"*":"")],["Checkpoint reuse",Math.round(100*reuse/Math.max(1,sum("judged")))+"%"],["Failed attempts",sum("failures")]]){
  const card=node("article",title);card.append(node("b",fmt(value)));cards.append(card)
 }
 for(const j of jobs.filter(j=>!el("#filter").value||j.state===el("#filter").value)){
  const tr=node("tr",""),time=(j.state==="running"?Date.now():j.updated)-j.started;
  for(const v of [j.id.slice(0,8),j.state,fmt(j.rows),fmt(j.written),j.started&&time>0?(j.rows*1000/time).toFixed(1):"–",j.busy+" / "+j.workers,fmt(j.turns),fmt(j.tokens)+(j.incomplete?"*":""),j.retries,j.failures,new Date(j.updated).toLocaleString()])tr.append(node("td",v));
  tr.cells[0].title=j.id;tr.cells[1].dataset.state=j.state;body.append(tr)
 }
 el("#empty").hidden=body.rows.length>0;
 if(jobs.length)el("#empty").textContent="No jobs match this filter."
}
el("#filter").onchange=render;
async function refresh(){
 try{const r=await fetch("jobs");if(!r.ok)throw Error();jobs=await r.json();render();el("#status").textContent="Live · "+new Date().toLocaleTimeString()}
 catch{el("#status").textContent="Disconnected · retrying"}
 setTimeout(refresh,2000)
}
refresh();
</script></html>`;
