import { dashboard } from "./dashboard-client.mjs";

export const page = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lev · Dashboard</title>
<style>
:root{color-scheme:light;--bg:#f6f7fb;--card:#fff;--ink:#191c30;--sub:#62697e;--line:#e4e6ef;--shade:#f5f6fa;--purple:#7043df;--tint:#f1ecff;--green:#087758;--mint:#e2f7ef;--amber:#945509;--sand:#fff3dc;--red:#b33544;--pink:#ffebee;--base:#28a694;--bar:#8058e7}
:root.dark{color-scheme:dark;--bg:#12131b;--card:#1c1e2b;--ink:#f3f1ff;--sub:#b0b4c8;--line:#333748;--shade:#252836;--purple:#b69aff;--tint:#33294e;--green:#71dfbf;--mint:#163a36;--amber:#ffd28a;--sand:#433420;--red:#ffa6b4;--pink:#482932;--base:#44c4ad;--bar:#a987fe}
*{box-sizing:border-box}
body{margin:0;color:var(--ink);background:var(--bg);font:14px/1.5 "Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums}
header{background:var(--card);border-bottom:1px solid var(--line)}
main,.top{max-width:1232px;width:93%;margin:auto}
main{padding:30px 0 50px}
.flex,.top,nav,.actions,.brand,.link,.pill,.metric,.tools,.live,.key{display:flex;align-items:center;gap:10px}
.flex,.top{justify-content:space-between}
.flex,.tools,.actions{flex-wrap:wrap}
.brand{font-size:25px;font-weight:720;letter-spacing:-1.4px;gap:5px}
.brand svg{width:34px}
.top{gap:clamp(20px,5vw,72px)}
nav{align-self:stretch;gap:24px;overflow:auto}
a,button{color:var(--purple);cursor:pointer;text-decoration:none}
button,select{font:inherit;font-weight:550;border:none;background:none;padding:0}
select,.icon{background:var(--card);border:1px solid var(--line);border-radius:9px;color:var(--ink);padding:8px 12px;font-size:13px;cursor:pointer}
button:hover,a:hover{color:var(--purple);text-decoration:underline;text-underline-offset:4px}
:focus-visible{outline:3px solid var(--bar);outline-offset:3px}
nav a{padding:23px 1px 20px;font-weight:550;color:var(--sub);border-bottom:3px solid transparent}
nav a[aria-current]{color:var(--purple);border-color:var(--purple)}
.actions{margin-left:auto;gap:8px}
.live{color:var(--sub);font-size:13px;margin-right:9px;gap:7px}
.live:before{content:"";height:7px;width:7px;background:var(--green);border-radius:100%;box-shadow:0 0 0 4px var(--mint)}
.live.off:before{background:var(--amber);box-shadow:0 0 0 4px var(--sand)}
.icon{display:grid;place-items:center;padding:8px}
.icon:hover{background:var(--shade)}
svg{vertical-align:middle;flex-shrink:0}
h1,h2,h3,p{margin:0}
h1{font-size:32px;letter-spacing:-1.25px;line-height:1.25}
h2{font-size:19px;letter-spacing:-.55px}
h3{font-size:15px;letter-spacing:-.22px}
p,.sub,small{color:var(--sub)}
small,.small{font-size:12px}
.title{margin-bottom:21px}
.section{margin:27px 0 13px}
.panel,.card{background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:0 2px 4px #15204a03;min-width:0}
.panel{overflow:hidden}
.pad{padding:21px 23px}
.cards,.split{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.split{grid-template-columns:minmax(0,1.65fr) minmax(320px,1fr)}
.card{display:flex;flex-direction:column;align-items:flex-start;padding:18px 20px;color:var(--ink);text-align:left;gap:10px}
a.card:hover{text-decoration:none;border-color:var(--bar)}
.metric{font-weight:550;font-size:13px;color:var(--sub)}
.badge{width:31px;height:31px;display:grid;place-items:center;border-radius:9px;background:var(--tint);color:var(--purple)}
.card:nth-child(2) .badge,.card:nth-child(4) .badge{background:var(--mint);color:var(--green)}
.value{font-weight:650;letter-spacing:-1px;font-size:clamp(23px,2.3vw,32px);line-height:1.23;overflow-wrap:anywhere}
.card small{margin-top:auto}
.pill{display:inline-flex;line-height:1.5;font-size:12px;font-weight:600;padding:3px 9px;border-radius:7px;background:var(--shade);color:var(--sub);gap:6px}
.pass,.completed,.running{background:var(--mint);color:var(--green)}
.review,.paused,.interrupted,.partial,.warn{background:var(--sand);color:var(--amber)}
.regression,.failed,.cancelled{background:var(--pink);color:var(--red)}
.tools{gap:12px}
.link{gap:5px;font-size:13px;font-weight:600}
.notice{margin:14px 0;padding:12px 16px;border-radius:10px}
.empty{text-align:center;padding:36px 20px}
.empty p,.panel p{margin-top:6px;font-size:13px;line-height:1.65}
code{font:12px/1.5 ui-monospace,Consolas,monospace;overflow-wrap:anywhere;background:var(--shade);color:var(--ink);border-radius:5px;padding:3px 6px}
details{color:var(--sub);font-size:13px;margin:15px 0}
summary{cursor:pointer;color:var(--purple);font-weight:600}
details p{margin:10px 0 0}
.scroll{overflow:auto}
table{border-collapse:collapse;width:100%;white-space:nowrap;text-align:right;font-size:13px}
th,td{padding:13px 17px}
th{background:var(--shade);font-size:12px;color:var(--sub);font-weight:550}
td{border-top:1px solid var(--line)}
td:first-child,th:first-child,td:nth-child(2),th:nth-child(2){text-align:left}
tbody tr:hover{background:var(--shade)}
tr.chosen{background:var(--tint)}
tr.chosen td:first-child{box-shadow:inset 3px 0 var(--purple)}
.key{display:inline-flex;gap:6px;color:var(--sub);font-size:12px}
.key:before{content:"";width:9px;height:9px;border-radius:3px;background:var(--base)}
.key.alt:before{background:var(--bar)}
.plot{margin:22px 2px 6px;overflow-x:auto;padding-top:8px}
.chart{height:171px;position:relative;margin:0 0 31px 50px;min-width:var(--plot-width)}
.line{position:absolute;border-top:1px dashed var(--line);left:0;right:0}
.line span{position:absolute;right:calc(100% + 10px);transform:translateY(-55%);font-size:11px;color:var(--sub)}
.bars{position:absolute;inset:0;display:flex;justify-content:space-around;gap:2px}
.group{flex:1;display:flex;align-items:flex-end;justify-content:center;gap:4%;position:relative}
.bar{width:31%;max-width:39px;background:var(--base);border-radius:5px 5px 0 0;position:relative}
.bar.alt{background:var(--bar)}
.solo{width:65%;max-width:65px}
.bar span{position:absolute;left:50%;transform:translateX(-50%);bottom:calc(100% + 3px);font-size:11px;font-weight:600;color:var(--ink)}
.xlabel{position:absolute;top:calc(100% + 9px);color:var(--sub);font-size:11px;white-space:nowrap}
.compare{display:grid;grid-template-columns:1.15fr 1fr 1fr;align-items:center;text-align:right;padding:13px 0;border-bottom:1px solid var(--line);gap:6px}
.compare>:first-child{text-align:left;color:var(--sub);font-size:13px}
.compare .key{justify-content:end}
.compare strong{color:var(--purple)}
.summary{margin-top:16px}
.summary strong{font-size:17px;letter-spacing:-.4px}
#errors:empty{display:none}
@media(max-width:920px){.top{flex-wrap:wrap;gap:0;padding-top:13px}.actions{order:1}nav{order:2;width:100%}nav a{padding:15px 1px 12px}.split{grid-template-columns:1fr}.cards{grid-template-columns:1fr 1fr;gap:10px}.card{padding:14px}main{padding-top:21px}}
@media(max-width:550px){.top,main{width:92%}.pad{padding:16px}.brand{font-size:22px}nav{gap:0;justify-content:space-between;font-size:13px}.metric{gap:6px;font-size:12px}.card{padding:12px;gap:8px}.badge{width:24px;height:24px}.live{font-size:11px;margin-right:4px}.pill{font-size:11px}.bar span{display:none}h1{font-size:27px}.section{margin-top:21px}.chart{margin-left:36px;min-width:var(--mobile-width)}.tools{gap:8px}.top .actions{gap:6px}.compare{font-size:13px}}
</style></head>
<body>
<header><div class="top">
<div class="brand"><svg viewBox="0 0 70 64" aria-hidden="true"><path fill="var(--purple)" d="M6 6h13v39h22L28 58H6z"/><path fill="#ab87ff" d="M19 45h22L28 58H6z"/><path fill="var(--purple)" d="M23 31l8.5-8.5 7.5 7.5 16-16 8.5 8.5L39 47z"/></svg>Lev</div>
<nav aria-label="Dashboard views"><a href="#overview">Overview</a><a href="#usage">Usage</a><a href="#jobs">Jobs</a><a href="#benchmarks">Benchmarks</a></nav>
<div class="actions"><span id="status" class="live off" role="status">Connecting…</span>
<button class="icon" id="refresh" aria-label="Refresh data" title="Refresh data"></button>
<button class="icon" id="theme" aria-label="Toggle theme" title="Toggle theme"></button></div>
</div></header>
<main><div id="errors" class="notice warn" role="alert"></div><div id="view"><p>Loading local activity…</p></div></main>
<script>(${dashboard.toString()})();</script></body></html>`;
