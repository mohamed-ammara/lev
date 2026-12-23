// Embedded in the local dashboard. All record values are rendered as text.
export function dashboard() {
  const $ = id => document.getElementById(id);
  const icons = {
    refresh: "M20 6v6h-6M4 18v-6h6M5 8a8 8 0 0 1 15 4M4 12a8 8 0 0 0 15 4",
    theme: "M21 13a9 9 0 1 1-10-10 8 8 0 0 0 10 10Z",
    jobs: "M3 5h18v6H3zM3 15h18v5H3zM7 8h1M7 17.5h1",
    activity: "M2 12h5l3-9 4 18 3-9h5",
    items: "m3 7 9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5",
    tokens: "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10",
    reports: "M4 3v17h17M9 15v-3m5 3V6m5 9V9",
    arrow: "M5 12h14m-6-6 6 6-6 6",
  };
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    const path = document.createElementNS(svg.namespaceURI,"path");
    for (const [k,v] of Object.entries({width:17,height:17,viewBox:"0 0 24 24",fill:"none",
      stroke:"currentColor","stroke-width":1.8,"stroke-linejoin":"round","stroke-linecap":"round","aria-hidden":true}))
      svg.setAttribute(k,v);
    path.setAttribute("d",icons[name]);
    svg.append(path);
    return svg;
  }
  function node(tag,cls,...children) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    el.append(...children.filter(c => c != null));
    return el;
  }
  const box = (cls,...children) => node("div",cls,...children);
  const sub = text => node("small","sub",text);
  const num = n => n == null ? "—" : n.toLocaleString();
  const fixed = (n,places=2) => n == null ? "—" : n.toLocaleString(undefined,
    { minimumFractionDigits:places, maximumFractionDigits:places });
  const time = n => new Date(n).toLocaleTimeString();
  const stamp = n => n ? new Date(n).toLocaleString(undefined,
    { month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit" }) : "—";
  const day = date => new Date(date+"T12:00:00").toLocaleDateString(undefined,{month:"short",day:"numeric"});
  const sum = (rows,k) => rows.reduce((s,r) => s+r[k],0);
  const tokens = rows => sum(rows,"input_tokens")+sum(rows,"output_tokens");
  const rate = rows => sum(rows,"elapsed_ms") ? sum(rows,"completed_items")*1000/sum(rows,"elapsed_ms") : null;
  const mark = rows => rows.some(r => r.unmetered_batches || r.failed_calls) ? "*" : "";
  const badge = text => node("span","pill "+text,text.charAt(0).toUpperCase()+text.slice(1));
  const labels = {mcp:"MCP",cli:"CLI",job:"Background job",legacy:"Legacy",colab:"Colab",
    windows:"Windows",linux:"Linux",macos:"macOS",wsl:"WSL",local:"Local"};
  const options = {period:"7",source:"",metric:"items",filter:"",platform:"",report:""};
  let data, previous, timer, busy = false;
  const expanded = new Set();
  function instructions(title,...children) {
    const details = node("details","",node("summary","",title),...children);
    details.open = expanded.has(title);
    details.ontoggle = () => {
      if (!details.isConnected) return;
      if (details.open) expanded.add(title);
      else expanded.delete(title);
    };
    return details;
  }
  function link(to,text) {
    const a = node("a","link",text,icon("arrow"));
    a.href = "#"+to;
    return a;
  }
  function select(label,key,choices) {
    const el = node("select");
    el.setAttribute("aria-label",label);
    for (const [value,title] of Object.entries(choices))
      el.add(new Option(title,value,false,options[key]===value));
    el.onchange = () => {
      options[key] = el.value;
      if (key === "platform") options.report = "";
      render();
    };
    return el;
  }
  function card(title,value,note,symbol,to) {
    const el = node(to ? "a" : "article","card",box("metric",box("badge",icon(symbol)),title),
      box("value",value),sub(note));
    if (to) el.href = "#"+to;
    return el;
  }
  const heading = (name,...tools) => box("title flex",node("h1","",name),box("tools",...tools));
  const section = (name,...tools) => box("section flex",node("h2","",name),box("tools",...tools));
  const empty = (title,...note) => box("panel empty",node("h3","",title),node("p","",...note));
  function table(head,rows) {
    const body = node("tbody");
    for (const row of rows) {
      const tr = node("tr",row.chosen ? "chosen" : "");
      for (const cell of row) tr.append(node("td","",cell));
      body.append(tr);
    }
    return box("panel scroll",node("table","",
      node("thead","",node("tr","",...head.map(s=>node("th","",s)))),body));
  }
  function setup() {
    return instructions("How to track MCP and CLI calls",
      node("p","","Set ",node("code","","$env:LUNA_STATS = '1'"),
        " in the PowerShell session where you run commands or submit jobs. On macOS or Linux, use ",
        node("code","","export LUNA_STATS=1"),". For MCP, set ",node("code","","LUNA_STATS=1"),
        " in the server environment and restart it. Only future calls are recorded. Text and answers stay out of the log."));
  }
  function chart(groups,unit) {
    const peak = Math.max(1,...groups.flatMap(g=>g.values));
    const scale = 10**Math.floor(Math.log10(peak/4));
    const step = Math.ceil(peak*1.14/4/scale)*scale;
    const grid = box("chart");
    const bars = box("bars");
    const dense = groups.length > 7;
    const compact = new Intl.NumberFormat(undefined,{notation:"compact",maximumFractionDigits:1});
    grid.style.setProperty("--plot-width",(groups.length * (dense ? 16 : groups[0].values.length * 44))+"px");
    grid.style.setProperty("--mobile-width",(groups.length * (dense ? 16 : groups[0].values.length * 30))+"px");
    for (let i=0;i<=4;i++) {
      const line = box("line",node("span","",compact.format(i*step)));
      line.style.bottom = i*25+"%";
      grid.append(line);
    }
    groups.forEach(({title,values},i) => {
      const group = box("group");
      const desc = title+" · "+values.map((v,j)=>
        (values.length===1?"":j?"Candidate ":"Baseline ")+fixed(v)+" "+unit).join(", ");
      group.setAttribute("role","img");
      group.setAttribute("aria-label",desc);
      group.title = desc;
      values.forEach((v,j) => {
        const bar = box("bar"+(values.length===1?" alt solo":j?" alt":""));
        bar.style.height = v/(step*4)*100+"%";
        if (!dense && (v || groups.length===1)) bar.append(node("span","",v>=1000 ? compact.format(v) : Number(v.toFixed(2)).toLocaleString()));
        group.append(bar);
      });
      if (!dense || (i%5===2)) group.append(node("span","xlabel",title));
      bars.append(group);
    });
    grid.append(bars);
    return box("plot",grid);
  }
  function calls(rows,active=false) {
    return table([active?"Started":"Date","Source","Operation","Tier","Items","Batches","Tokens","Time","Status"],
      rows.map(r => [r.started?stamp(r.started):r.date,labels[r.source],r.method,r.tier,num(r.completed_items),
        num(r.batches),num(tokens([r]))+mark([r]),fixed((active ? Date.now()-r.started : r.elapsed_ms)/1000,1)+" s",
        badge(active?"running":r.failed_calls?"failed":r.unmetered_batches?"partial":"completed")]));
  }
  function live() {
    const rows = data.active ?? [];
    return rows.length ? box("",section("In progress",sub("Tracked scheduler calls")),calls(rows,true)) : null;
  }
  function overview(view) {
    const active = data.active ?? [], jobs = data.jobs ?? [];
    const today = data.usage?.daily.filter(d=>d.date===data.usage.dates.at(-1)) ?? [];
    const reports = data.benchmarks?.reports ?? [];
    const running = jobs.filter(j=>j.state==="running");
    view.append(heading("Overview",sub("Local time · "+new Date().toLocaleDateString(undefined,
      {weekday:"long",month:"long",day:"numeric"}))),
      box("cards",
        card("Running jobs",data.jobs?num(running.length):"—",data.jobs?sum(jobs,"busy")+" active job workers":"Jobs unavailable","jobs","jobs"),
        card("Active calls",data.active?num(active.length):"—",data.usage?num(sum(today,"calls"))+" recorded today":"History unavailable","activity","usage"),
        card("Tokens today",today.length?num(tokens(today))+mark(today):"—",today.length?num(sum(today,"completed_items"))+" tracked items":data.usage?"No calls recorded today":"History unavailable","tokens","usage"),
        card("Benchmarks",data.benchmarks?num(reports.length):"—",reports.length?reports.filter(r=>r.verdict==="pass").length+" comparisons passed":"Imported reports","reports","benchmarks")));
    if (active.length) view.append(live());
    if (running.length) view.append(section("Running pipelines",link("jobs","View all jobs")),jobTable(running));
    if (reports.length) {
      view.append(section("Latest benchmark",link("benchmarks","All benchmarks")),comparison(reports[0]));
    }
    const recent = data.usage?.recent ?? [];
    if (recent.length) view.append(section("Recent calls",link("usage","View usage")),calls(recent.slice(0,5)));
    else if (data.usage) view.append(section("Call history",link("usage","Usage details")),
      box("panel pad",node("h3","","No recorded calls in the past 30 days"),
        node("p","","Tracking is off by default. Enable it in the CLI or MCP server to see live calls and usage history."),setup()));
    if (!reports.length && data.benchmarks) view.append(section("Benchmarks"),importHint());
    if (!running.length && jobs.length) view.append(section("Recent jobs",link("jobs","Job history")),jobTable(jobs.slice(0,4)));
  }
  function usage(view) {
    view.append(heading("Usage",select("Call source","source",{"":"All sources",mcp:"MCP",cli:"CLI",job:"Background jobs",legacy:"Legacy"}),
      select("Period","period",{1:"Today",7:"Last 7 days",30:"Last 30 days"})));
    const history = data.usage;
    const active = (data.active ?? []).filter(r=>!options.source||r.source===options.source);
    if (!history) {
      if (active.length) view.append(section("In progress"),calls(active,true));
      return;
    }
    const dates = history.dates.slice(-Number(options.period));
    const match = r => (!options.source || options.source===r.source) && dates.includes(r.date);
    const rows = history.daily.filter(match);
    const total = k=>sum(rows,k);
    view.append(box("cards",
      card("Tracked calls",num(total("calls")),num(total("failed_calls"))+" failed calls","activity"),
      card("Completed items",num(total("completed_items")),num(total("batches"))+" batches","items"),
      card("Items / second",fixed(rate(rows)),fixed(total("elapsed_ms")/1000,1)+" s processing","reports"),
      card("Reported tokens",num(tokens(rows))+mark(rows),num(total("unmetered_batches"))+" unmetered batches","tokens")));
    if (active.length) view.append(section("In progress"),calls(active,true));
    if (!rows.length) {
      view.append(section("Call history"),empty("No matching usage","Try another source or date range, or enable local tracking."),setup());
      return;
    }
    const metrics = {items:"Completed items",rate:"Items / second",tokens:"Tokens",calls:"Calls"};
    const groups = dates.map(d=>{
      const daily = rows.filter(r=>r.date===d);
      return {title:day(d),values:[({items:sum(daily,"completed_items"),rate:rate(daily)??0,
        tokens:tokens(daily),calls:sum(daily,"calls")})[options.metric]]};
    });
    const summary = (title,v)=>box("compare",node("span","",title),null,node("span",""),node("strong","",num(v)));
    view.append(section("Daily activity",select("Chart metric","metric",metrics)),
      box("split",box("panel pad",node("h3","",metrics[options.metric]),chart(groups,metrics[options.metric])),
        box("panel pad",node("h3","","Token breakdown"),summary("Input",total("input_tokens")),
          summary("Cached input",total("cached_input_tokens")),summary("Output",total("output_tokens")),
          node("p","","Input includes cached tokens. * marks missing usage or a failed call."))));
    const byTier = [...new Set(rows.map(r=>r.tier))].map(tier=>{
      const list = rows.filter(r=>r.tier===tier);
      return [tier==="default"?"Default / unknown":tier,num(sum(list,"calls")),num(sum(list,"completed_items")),
        fixed(rate(list)),num(tokens(list))+mark(list),num(sum(list,"failed_attempts"))];
    });
    view.append(section("GPT-6 Luna Low",sub("By requested service tier")),
      table(["Tier","Calls","Items","Items/s","Tokens","Failed attempts"],byTier),
      node("p","summary small","Throughput divides completed judgments by summed processing time. A pipeline may record multiple calls. Job counters and benchmarks are kept separate."));
    const recent = history.recent.filter(match);
    view.append(section("Recent calls",sub("Filtered from the latest 100 records")),
      recent.length ? calls(recent) : empty("No matching recent calls","Older records are included in the daily totals."),setup());
  }
  function jobTable(rows) {
    return table(["Job ID","State","Rows read","Written","Rows/s","Workers","Turns","Tokens","Retries","Failures","Updated"],
      rows.map(j=>{
        const ms = (j.state==="running"?Date.now():j.updated)-j.started;
        const id = node("code","",j.id.slice(0,8));
        id.title = j.id;
        return [id,badge(j.state),num(j.rows),num(j.written),j.started&&ms>0?fixed(j.rows*1000/ms,1):"—",
          j.busy+" / "+j.workers,num(j.turns),num(j.tokens)+(j.incomplete?"*":""),num(j.retries),num(j.failures),stamp(j.updated)];
      }));
  }
  function jobs(view) {
    view.append(heading("Jobs",sub("Background pipelines")));
    if (!data.jobs) return;
    const list = data.jobs, total = key=>sum(list,key);
    const states = ["created","queued","running","paused","completed","failed","cancelled","interrupted","unknown"];
    const filter = select("Filter jobs","filter",{"":"All jobs",...Object.fromEntries(states.map(s=>[s,s[0].toUpperCase()+s.slice(1)]))});
    const rows = list.filter(j=>!options.filter||j.state===options.filter);
    view.append(box("cards",
      card("Running jobs",num(list.filter(j=>j.state==="running").length),num(total("busy"))+" active workers","jobs"),
      card("Rows read",num(total("rows")),num(total("written"))+" written","items"),
      card("Reported tokens",num(total("tokens"))+(list.some(j=>j.incomplete)?"*":""),num(total("turns"))+" turns","tokens"),
      card("Checkpoint reuse",total("judged")?fixed(total("checkpoint_hits")*100/total("judged"),1)+"%":"—",
        num(total("failures"))+" failed attempts","activity")),
      section("Job history",filter),
      rows.length ? jobTable(rows) : list.length ? empty("No jobs match this filter","Select All jobs to reset the view.") :
        empty("No background jobs yet","Submit a pipeline with ",node("code","","lev jobs submit flow.json"),"."),
      node("p","small summary","Totals cover the latest attempt of every retained job. * marks incomplete token data. Row counts update at chunk boundaries."));
  }
  function comparison(report) {
    const a = report.baseline, b = report.candidate;
    const metric = (title,fn)=>box("compare",node("span","",title),node("span","",a?fn(a):"—"),node("strong","",fn(b)));
    const groups = b.seconds.map((v,i)=>({title:a?"Pair "+(i+1):"Run",values:a?[a.seconds[i],v]:[v]}));
    const change = a ? (b.rate/a.rate-1)*100 : null;
    return box("split",
      box("panel pad",box("flex",box("tools",node("h3","",labels[report.source]+" · Up to "+report.workers+(report.workers===1?" worker":" workers")),badge(report.verdict)),
        sub(stamp(report.at))),box("flex summary",sub("Call duration · seconds"),
          box("tools",a?node("span","key","Baseline"):null,node("span","key alt",a?"Candidate":"Run"))),
        chart(groups,"s"),box("flex",sub(num(b.items/b.seconds.length)+" items per call"),
          sub(report.dataset?"Dataset "+report.dataset:"Dataset ID unavailable"))),
      box("panel pad",node("h3","",a?"Model performance":"Run performance"),
        box("compare",sub("Metric"),a?node("span","key","Baseline"):node("span"),node("span","key alt",a?"Candidate":"Run")),
        metric("Accuracy",r=>fixed(100*r.correct/r.items)+"%"),
        metric("Items / sec",r=>fixed(r.rate)),metric("Tokens / item",r=>fixed(r.tokens/r.items)),
        metric("Correct",r=>num(r.correct)+" / "+num(r.items)),
        box("flex summary",sub(a?"Throughput change":"Duration"),
          node("strong","",a?(change>0?"+":"")+fixed(change)+"%":fixed(b.seconds[0])+" s"))));
  }
  function importHint() {
    return empty("No benchmarks imported","Import a completed JSON report with ",
      node("code","","lev benchmarks import report.json --source colab"),".");
  }
  function benchmarks(view) {
    view.append(heading("Benchmarks",select("Benchmark source","platform",{"":"All environments",
      ...Object.fromEntries(["colab","windows","wsl","linux","macos","local"].map(k=>[k,labels[k]]))})));
    if (!data.benchmarks) return;
    const all = data.benchmarks.reports;
    const reports = all.filter(r=>!options.platform||r.source===options.platform);
    if (!reports.length) {
      view.append(all.length ? empty("No matching reports","Choose another environment.") : importHint());
      return;
    }
    const report = reports.find(r=>r.id===options.report) ?? reports[0];
    view.append(comparison(report),
      node("p","small summary",report.baseline ?
        "Throughput uses median call duration per build. Accuracy uses all repeated judgments. Verdicts come from the imported report."+
        (report.wall?" Both builds including waits processed "+fixed(report.wall)+" items/s.":"")
        : "Single-run throughput uses the elapsed time in the imported report."),
      section("Benchmark history",sub("Select a date to inspect a run")),
      table(["Run date","Environment","Dataset","Worker limit","Calls","Accuracy","Items/s","Tokens/item","Result"],
        reports.map(r=>{
          const item = node("button","",stamp(r.at));
          item.setAttribute("aria-pressed",r===report);
          item.onclick = () => {options.report=r.id;render();window.scrollTo(0,0)};
          const b = r.candidate;
          const row = [item,labels[r.source],r.dataset??"—",num(r.workers),num(b.seconds.length*(r.baseline?2:1)),
            fixed(100*b.correct/b.items)+"%",fixed(b.rate),fixed(b.tokens/b.items),badge(r.verdict)];
          row.chosen = r===report;
          return row;
        })),
      node("p","small summary","Latest 100 reports. Paired rows show the candidate. Dataset IDs are short file fingerprints."),
      instructions("Import another report",
        node("p","","Run ",node("code","","lev benchmarks import report.json --source colab"),
          " in a terminal. Choose local, colab, windows, wsl, linux or macos. The dashboard refreshes automatically.")));
  }
  function render(poll = false) {
    if (!data) return;
    const tab = location.hash.slice(1);
    const pages = { overview,usage,jobs,benchmarks };
    const name = Object.hasOwn(pages,tab) ? tab : "overview";
    const errors = Object.keys(data).filter(k=>data[k]===null).map(k=>"Unable to read "+k+".");
    if (data.usage?.invalid) errors.push(data.usage.invalid+" invalid usage records skipped.");
    if (data.benchmarks?.invalid) errors.push(data.benchmarks.invalid+" invalid reports skipped.");
    const message = errors.join(" ");
    if ($("errors").textContent!==message) $("errors").textContent = message;
    // Preserve keyboard focus and open controls when only another tab changed.
    const visible = name==="overview" ? data : name==="usage" ? [data.usage,data.active] : data[name];
    const signature = JSON.stringify([name,visible]);
    const liveCalls = (name==="overview" || name==="usage") && data.active?.length;
    const liveJobs = (name==="overview" || name==="jobs") && data.jobs?.some(j=>j.state==="running");
    if (poll && previous===signature && !liveCalls && !liveJobs) return;
    for (const a of document.querySelectorAll("nav a")) {
      if (a.hash==="#"+name) a.setAttribute("aria-current","page");
      else a.removeAttribute("aria-current");
    }
    const view = $("view");
    const focus = document.activeElement.getAttribute("aria-label");
    const left = view.dataset.tab===name ? [...view.querySelectorAll(".scroll,.plot")].map(el=>el.scrollLeft) : [];
    view.dataset.tab = name;
    view.replaceChildren();
    pages[name](view);
    view.querySelectorAll(".scroll,.plot").forEach((el,i)=>{el.scrollLeft=left[i]??0});
    if (focus) [...view.querySelectorAll("select")].find(el=>el.getAttribute("aria-label")===focus)?.focus({preventScroll:true});
    document.title = "Lev · "+view.querySelector("h1").textContent;
    previous = signature;
  }
  async function refresh() {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),15000);
    try {
      const r = await fetch("overview",{signal:controller.signal,cache:"no-store"});
      if (!r.ok) throw Error();
      data = await r.json();
      render(true);
      $("status").className = "live";
      $("status").textContent = "Live · "+time(Date.now());
    } catch {
      $("status").className = "live off";
      $("status").textContent = "Disconnected · retrying";
    } finally {
      clearTimeout(timeout);
      busy = false;
      timer = setTimeout(refresh,2000);
    }
  }
  $("refresh").append(icon("refresh"));
  $("refresh").onclick = refresh;
  $("theme").append(icon("theme"));
  document.documentElement.classList.toggle("dark",matchMedia("(prefers-color-scheme: dark)").matches);
  $("theme").onclick = ()=>document.documentElement.classList.toggle("dark");
  window.addEventListener("hashchange",()=>{render();window.scrollTo(0,0)});
  refresh();
}
