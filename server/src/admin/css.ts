/**
 * How /admin looks. The values are the site's night palette and scales
 * (src/ui/tokens.css), written out: this page is served on its own and
 * imports nothing.
 *
 * Order: tokens, page frame and menu, page head, cards and figures, charts,
 * calendar and day view, lists and tables, the older panels' own rules, phone.
 */
export const ADMIN_CSS = `
  :root{
    color-scheme:dark;
    --bg:#0B1120; --bg2:#131B2D; --bg3:#1E2942; --line:#243049; --line2:#33415C;
    --tx:#F1F4FB; --mut:#A6B0C8; --dim:#8690A7;
    --blue:#7FB0FF; --act:#1C6FE0; --act2:#155EC4; --here:rgba(127,176,255,.14);
    --green:#3FC77F; --gold:#F5B43C; --red:#F06A5F; --violet:#9887ef; --teal:#00a888;
    /* Chart colours, in this order and no other: checked as a set for colour-blind
       readers and for contrast on --bg2. One series is always the first. */
    --s1:#338ced; --s2:#e76624; --s3:#00a888; --s4:#d28e05;
    /* The calendar's five steps, few to many. White is readable on each. */
    --h1:#15294A; --h2:#143A6B; --h3:#154C90; --h4:#1A5DB1; --h5:#2370CD;
    --r:12px; --r2:16px;
    --ease:cubic-bezier(.22,1,.36,1);
  }
  *{ box-sizing:border-box; }
  html,body{ overflow-x:clip; }
  body{ margin:0; background:var(--bg); color:var(--tx); font:14px/1.55 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; -webkit-font-smoothing:antialiased; }
  [hidden]{ display:none !important; }
  a{ color:var(--blue); }
  code{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:.92em; }
  .muted{ color:var(--mut); } .dim{ color:var(--dim); } .warn{ color:var(--gold); }
  .vh{ position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }

  select,button,input{ font:inherit; font-size:13px; color:var(--tx); }
  select,button{ background:var(--bg3); border:1px solid var(--line2); border-radius:8px; padding:6px 12px; min-height:34px; cursor:pointer; transition:border-color .15s,background-color .15s; }
  input{ background:var(--bg); border:1px solid var(--line2); border-radius:8px; padding:6px 10px; min-height:34px; max-width:100%; }
  button:hover,select:hover{ border-color:var(--dim); background:var(--line); }
  button:disabled{ opacity:.5; cursor:default; }
  button.primary{ background:var(--act); color:#fff; border-color:var(--act); font-weight:600; }
  button.primary:hover{ background:var(--act2); }
  button.danger{ color:var(--red); border-color:#5a2a2a; }
  button.danger:hover{ background:#2a1518; border-color:var(--red); }
  button.quiet{ background:transparent; border-color:transparent; color:var(--mut); }
  button.quiet:hover{ background:var(--bg3); color:var(--tx); }
  :focus-visible{ outline:2px solid var(--blue); outline-offset:2px; }

  /* ---- the frame: a menu down the side, the screen beside it ---- */
  .shell.in{ display:grid; grid-template-columns:236px minmax(0,1fr); align-items:start; }
  .side{ position:sticky; top:0; height:100vh; overflow-y:auto; border-right:1px solid var(--line); background:#0D1424; padding:16px 12px; display:flex; flex-direction:column; scrollbar-width:thin; }
  .brand{ font-weight:700; font-size:16px; letter-spacing:-.01em; padding:2px 10px 14px; }
  .brand b{ color:#4A92F2; } .brand span{ font-weight:400; color:var(--dim); font-size:13px; }
  .tabs{ display:flex; flex-direction:column; gap:1px; }
  .tabs .grp{ font-size:12px; color:var(--dim); padding:16px 10px 5px; }
  .tab{ display:inline-flex; align-items:center; gap:8px; padding:7px 13px; border-radius:999px; border:1px solid var(--line2);
        background:transparent; color:var(--mut); font-size:13px; font-weight:600; cursor:pointer; white-space:nowrap; min-height:34px; }
  .tab:hover{ background:var(--bg3); color:var(--tx); }
  .tab[aria-current="true"]{ background:var(--here); color:var(--tx); border-color:transparent; }
  .tabs .tab{ width:100%; border-radius:8px; border-color:transparent; padding:7px 10px; text-align:left; font-weight:500; gap:10px; }
  .tabs .tab > span:not(.pill){ flex:1; }
  .tabs .tab[aria-current="true"]{ font-weight:600; }
  .ic{ width:18px; height:18px; flex:none; fill:none; stroke:currentColor; stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round; opacity:.85; }
  .pill{ font-size:11.5px; font-weight:600; padding:1px 8px; border-radius:999px; background:var(--line2); color:var(--tx); font-variant-numeric:tabular-nums; }
  .pill.warn{ background:var(--gold); color:#2a1d00; }
  .foot{ margin-top:auto; padding-top:16px; display:grid; gap:4px; }
  .foot button{ text-align:left; }
  .foot .badge{ justify-self:start; margin:0 0 4px 10px; }
  .bar{ display:none; }

  main{ max-width:1240px; padding:22px 32px 72px; min-width:0; }
  .phead{ display:flex; align-items:flex-start; justify-content:space-between; gap:14px 24px; flex-wrap:wrap; margin-bottom:18px; }
  .phead h1{ font-size:26px; line-height:1.2; letter-spacing:-.02em; margin:0; font-weight:700; text-wrap:balance; }
  .phead p{ margin:5px 0 0; color:var(--mut); font-size:13.5px; max-width:68ch; }
  .pctl{ display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .pctl .when{ font-size:12px; color:var(--dim); }
  .seg{ display:inline-flex; border:1px solid var(--line2); border-radius:9px; overflow:hidden; }
  .seg button{ border:0; border-radius:0; background:transparent; color:var(--mut); padding:6px 13px; }
  .seg button + button{ border-left:1px solid var(--line2); }
  .seg button[aria-pressed="true"]{ background:var(--here); color:var(--tx); font-weight:600; }
  .jump{ display:flex; gap:6px; flex-wrap:wrap; margin:0 0 20px; }
  .jump button{ background:transparent; border-color:var(--line); color:var(--mut); border-radius:999px; min-height:30px; padding:3px 12px; font-size:12.5px; }
  .jump button:hover{ color:var(--tx); border-color:var(--line2); }
  #dash-body.busy{ opacity:.55; transition:opacity .15s; }

  /* ---- headings, cards, figures ---- */
  h2.sec{ font-size:17px; letter-spacing:-.01em; font-weight:650; margin:36px 0 12px; display:flex; align-items:baseline; gap:6px 10px; flex-wrap:wrap; scroll-margin-top:16px; }
  h2.sec:first-child{ margin-top:4px; }
  #day-month h2.sec:first-child{ margin-top:36px; }
  h2.sec .hint, h3.sub .hint{ font-weight:400; color:var(--dim); font-size:12.5px; letter-spacing:0; }
  h3.sub{ font-size:14px; margin:24px 0 10px; font-weight:600; display:flex; align-items:baseline; gap:9px; flex-wrap:wrap; }
  .grid{ display:grid; grid-template-columns:repeat(auto-fill,minmax(172px,1fr)); gap:12px; }
  .grid.two{ grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr)); }
  .grid.three{ grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr)); }
  .grid.pair{ grid-template-columns:repeat(2,minmax(0,1fr)); }
  .grid.tight{ grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr)); }
  .grid + .grid, .card + .grid, .grid + .card, .card + .card{ margin-top:12px; }
  .card{ background:var(--bg2); border:1px solid var(--line); border-radius:var(--r); padding:15px 16px; min-width:0; }
  .grid + div > .card:first-child, .grid + .chart{ margin-top:12px; }
  .grid > .card + .card, .grid > .card{ margin-top:0; }
  .k-val{ font-size:25px; font-weight:700; line-height:1.15; letter-spacing:-.02em; }
  .k-val .k-unit{ font-size:13px; font-weight:500; letter-spacing:0; color:var(--mut); margin-left:6px; }
  .k-val.none{ font-size:15px; font-weight:500; letter-spacing:0; color:var(--dim); line-height:29px; }
  .k-lab{ color:var(--tx); font-size:13px; margin-top:4px; }
  .k-sub{ font-size:12px; margin-top:4px; color:var(--green); line-height:1.45; }
  .k-sub.n{ color:var(--dim); }
  .k-how{ margin-top:8px; font-size:12px; color:var(--mut); line-height:1.55; }
  .k-how summary, .tv summary{ cursor:pointer; color:var(--dim); list-style:none; width:fit-content; }
  .k-how summary:hover, .tv summary:hover{ color:var(--blue); }
  .k-how summary::-webkit-details-marker, .tv summary::-webkit-details-marker{ display:none; }
  .k-how[open] summary{ margin-bottom:4px; }
  .lt{ font-size:14px; font-weight:600; color:var(--tx); margin:0 0 2px; }
  .lc{ color:var(--dim); font-size:12.5px; margin:0 0 12px; line-height:1.5; }
  .lede{ color:var(--mut); font-size:13.5px; margin:0 0 14px; max-width:74ch; }
  .note{ color:var(--dim); font-size:12.5px; margin:10px 0 0; line-height:1.6; max-width:92ch; }
  .empty{ color:var(--dim); font-size:13px; margin:0; padding:6px 0; }
  .callout{ background:var(--bg2); border:1px solid var(--line2); border-radius:var(--r); padding:12px 15px; margin:12px 0; color:var(--mut); font-size:13px; line-height:1.6; }
  .callout b{ color:var(--tx); }
  .callout.warn, .callout.gap{ border-color:#5b4820; background:#1f1a12; color:var(--mut); }
  .callout.warn b, .callout.gap b{ color:var(--gold); }
  .callout.bad{ border-color:#5a2a2a; background:#21141a; }
  .callout.bad b{ color:var(--red); }
  .badge{ font-size:12px; font-weight:500; padding:2px 10px; border-radius:999px; background:var(--bg3); color:var(--mut); white-space:nowrap; letter-spacing:0; }
  .badge.warn{ color:var(--gold); background:#2a2010; }
  .badge.good{ color:var(--green); background:#10291d; }

  /* Today's figures: the number, what a usual day is, and the two weeks behind it. */
  .heroes{ display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
  .hero{ display:grid; grid-template-rows:auto auto auto 1fr; text-align:left; background:var(--bg2); border:1px solid var(--line); border-radius:var(--r2); padding:16px 18px 14px; min-width:0; color:inherit; min-height:0; }
  button.hero:hover{ border-color:var(--line2); background:#162037; }
  .hero .hl{ font-size:13.5px; color:var(--mut); font-weight:500; }
  .hero .hv{ font-size:34px; font-weight:700; letter-spacing:-.03em; line-height:1.2; margin-top:2px; overflow-wrap:anywhere; }
  .hero .hv.none{ font-size:16px; font-weight:500; letter-spacing:0; color:var(--dim); line-height:41px; }
  .hero .hs{ font-size:12.5px; color:var(--dim); line-height:1.45; }
  .hero .spark{ align-self:end; }
  .up{ color:var(--green); font-weight:600; } .down{ color:var(--red); font-weight:600; }
  .spark{ display:flex; align-items:flex-end; gap:2px; height:34px; margin-top:12px; }
  .spark i{ flex:1; min-width:0; background:var(--line2); border-radius:2px 2px 0 0; min-height:2px; }
  .spark i.now{ background:var(--s1); }
  .spark i.nil{ background:transparent; border-bottom:2px dotted var(--line2); min-height:0; height:0; }

  /* ---- charts: plain boxes, so words never stretch with the picture ---- */
  .chart .plot{ position:relative; height:170px; margin:6px 0 0 38px; }
  .chart .gl{ position:absolute; left:0; right:0; border-top:1px solid var(--line); }
  .chart .gl span{ position:absolute; right:100%; margin-right:8px; transform:translateY(-50%); font-size:11px; color:var(--dim); white-space:nowrap; font-variant-numeric:tabular-nums; }
  .chart .cols{ position:absolute; inset:0; display:flex; align-items:stretch; }
  .chart .col{ flex:1 1 0; min-width:0; display:flex; flex-direction:column-reverse; align-items:center; gap:2px; padding:0; border:0; border-radius:0; background:transparent; min-height:0; cursor:default; }
  .chart button.col{ cursor:pointer; }
  .chart .col:hover, .chart .col:focus-visible{ background:rgba(127,176,255,.10); }
  .chart .col i{ display:block; width:76%; max-width:28px; border-radius:0; min-height:0; }
  .chart .col i:last-child{ border-radius:3px 3px 0 0; }
  .chart .col.nil{ background:repeating-linear-gradient(135deg,transparent 0 4px,rgba(134,144,167,.13) 4px 6px); }
  .chart .xs{ position:relative; height:18px; margin:6px 0 0 38px; font-size:11px; color:var(--dim); }
  .chart .xs span{ position:absolute; transform:translateX(-50%); white-space:nowrap; }
  .chart .xs span.a{ transform:none; } .chart .xs span.z{ transform:translateX(-100%); }
  .keys{ display:flex; gap:4px 16px; flex-wrap:wrap; font-size:12.5px; color:var(--mut); margin:0 0 6px; }
  .keys i{ display:inline-block; width:10px; height:10px; border-radius:3px; margin-right:7px; }
  .tv{ margin-top:8px; font-size:12px; }
  .tv table{ margin-top:8px; }
  .tv .scroll{ max-height:300px; overflow:auto; }
  #tip{ position:fixed; z-index:60; pointer-events:none; background:#070B14; border:1px solid var(--line2); border-radius:10px; padding:8px 11px; font-size:12.5px; line-height:1.5; max-width:260px; }
  #tip b{ font-variant-numeric:tabular-nums; } #tip .tt{ color:var(--mut); }
  #tip .tr{ display:flex; align-items:center; gap:7px; } #tip .tr i{ width:12px; height:3px; border-radius:2px; flex:none; }

  /* ---- the calendar and one day ---- */
  .daywrap{ display:grid; grid-template-columns:minmax(300px,360px) minmax(0,1fr); gap:20px 28px; align-items:start; }
  .cal{ position:sticky; top:16px; }
  .calhead{ display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:10px; }
  .calhead h2{ font-size:16px; margin:0; font-weight:650; }
  .calhead button{ min-width:36px; padding:4px 8px; }
  .calpick{ display:flex; align-items:center; gap:8px; margin-bottom:12px; font-size:12.5px; color:var(--mut); }
  .calpick select{ flex:1; min-width:0; }
  .calgrid{ display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:4px; }
  .calgrid .wd{ text-align:center; font-size:11.5px; color:var(--dim); padding-bottom:3px; }
  .cd{ position:relative; display:flex; flex-direction:column; justify-content:space-between; align-items:flex-start; aspect-ratio:1/1.02; min-height:0; padding:4px 5px; border-radius:8px; border:1px solid transparent; background:var(--bg3); color:#fff; text-align:left; }
  .cd:hover{ border-color:var(--blue); }
  .cd .n{ font-size:11px; line-height:1.2; color:rgba(241,244,251,.82); }
  .cd .v{ font-size:12.5px; font-weight:650; line-height:1.15; max-width:100%; overflow:hidden; white-space:nowrap; letter-spacing:-.02em; }
  .cd.l0{ background:var(--bg); border-color:var(--line); color:var(--dim); }
  .cd.l1{ background:var(--h1); } .cd.l2{ background:var(--h2); } .cd.l3{ background:var(--h3); } .cd.l4{ background:var(--h4); } .cd.l5{ background:var(--h5); }
  .cd.nil{ background:repeating-linear-gradient(135deg,var(--bg) 0 5px,#141c2f 5px 8px); border-color:var(--line); color:var(--dim); }
  .cd.off{ background:transparent; border-color:transparent; opacity:.4; cursor:default; }
  .cd.today .n{ font-weight:700; color:#fff; text-decoration:underline; text-underline-offset:3px; }
  .cd[aria-pressed="true"]{ outline:2px solid #fff; outline-offset:1px; }
  .cd .g{ position:absolute; top:5px; right:5px; width:7px; height:7px; border-radius:50%; background:var(--gold); }
  .callegend{ display:flex; align-items:center; gap:5px; margin-top:12px; font-size:12px; color:var(--dim); flex-wrap:wrap; }
  .callegend i{ width:15px; height:15px; border-radius:4px; }
  .callegend .sp{ flex:1; }
  .calsum{ margin:12px 0 0; font-size:13px; color:var(--mut); line-height:1.55; }
  .calsum b{ color:var(--tx); }
  .dayhead{ display:flex; align-items:flex-start; justify-content:space-between; gap:10px 16px; flex-wrap:wrap; margin-bottom:14px; scroll-margin-top:12px; }
  .dayhead h2{ margin:0; font-size:22px; letter-spacing:-.02em; font-weight:700; line-height:1.25; }
  .dayhead p{ margin:3px 0 0; color:var(--dim); font-size:12.5px; }
  .daynav{ display:flex; gap:6px; align-items:center; }
  .heroes.four{ grid-template-columns:repeat(4,minmax(0,1fr)); }
  .heroes.four .hero .hv{ font-size:30px; }
  .figs{ columns:2 300px; column-gap:12px; margin-top:12px; }
  .figs .card{ break-inside:avoid; margin:0 0 12px; }
  .fig{ display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 14px; padding:7px 0; border-bottom:1px solid var(--line); font-size:13.5px; }
  .fig:last-child{ border-bottom:0; padding-bottom:0; }
  .fig .fv{ font-weight:650; font-variant-numeric:tabular-nums; text-align:right; }
  .fig .fv.none{ font-weight:400; color:var(--dim); font-size:12.5px; }
  .fig .fu{ grid-column:1/-1; color:var(--dim); font-size:12px; line-height:1.4; }
  .fig.zero .fl, .fig.zero .fv{ color:var(--dim); font-weight:400; }

  /* ---- lists ---- */
  .row{ position:relative; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:0 12px; padding:6px 0 9px; font-size:13.5px; }
  .row .bg{ position:absolute; left:0; bottom:3px; height:3px; border-radius:2px; background:var(--s1); }
  .row::after{ content:""; position:absolute; left:0; right:0; bottom:3px; height:3px; border-radius:2px; background:var(--bg3); z-index:0; }
  .row .bg{ z-index:1; }
  .row.plain::after{ height:1px; bottom:0; background:var(--line); }
  .row .nm{ overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
  .row .vv{ font-variant-numeric:tabular-nums; color:var(--mut); white-space:nowrap; }
  .row .vv b{ color:var(--tx); font-weight:600; }
  .todo{ background:var(--bg2); border:1px solid var(--line); border-radius:var(--r); overflow:hidden; }
  .todo a{ display:flex; align-items:center; gap:14px; padding:12px 16px; border-bottom:1px solid var(--line); color:inherit; text-decoration:none; min-height:48px; }
  .todo a:last-child{ border-bottom:none; }
  .todo a:hover{ background:var(--bg3); }
  .todo .tn{ font-size:18px; font-weight:700; min-width:28px; font-variant-numeric:tabular-nums; color:var(--gold); }
  .todo a.clear{ min-height:40px; padding-block:8px; }
  .todo a.clear .tn{ color:var(--dim); font-weight:500; font-size:14px; }
  .todo a.clear .tl{ color:var(--mut); }
  .todo .tl{ flex:1; min-width:0; }
  .todo .tg{ font-size:12.5px; color:var(--blue); white-space:nowrap; }
  .fold{ margin-top:8px; } .fold > summary{ cursor:pointer; color:var(--mut); font-size:13px; padding:4px 0; width:fit-content; }
  .fold > .todo{ margin-top:6px; }
  .steps{ display:grid; gap:9px; }
  .step{ display:grid; grid-template-columns:minmax(120px,230px) minmax(0,1fr) minmax(64px,auto); gap:12px; align-items:center; font-size:13.5px; }
  .step .sbar{ height:10px; border-radius:5px; background:var(--bg3); overflow:hidden; }
  .step .sbar i{ display:block; height:100%; border-radius:5px; background:var(--s1); }
  .step .sbar i.unk{ background:repeating-linear-gradient(90deg, var(--line2) 0 6px, transparent 6px 12px); }
  .step .sn{ text-align:right; font-variant-numeric:tabular-nums; font-weight:600; white-space:nowrap; }
  .step .sn span{ font-weight:400; color:var(--dim); font-size:12px; margin-left:5px; }
  .frow{ display:grid; grid-template-columns:minmax(120px,210px) 1fr minmax(96px,124px); align-items:center; gap:12px; padding:7px 0; }
  .flab{ font-size:13.5px; line-height:1.35; min-width:0; }
  .flab .fsub{ display:block; font-size:12px; color:var(--dim); line-height:1.4; }
  .fbar{ background:var(--bg3); border-radius:5px; height:10px; overflow:hidden; }
  .ffill{ background:var(--s1); height:100%; border-radius:5px; }
  .fnum{ text-align:right; font-variant-numeric:tabular-nums; font-size:13px; }

  /* ---- tables ---- */
  table{ width:100%; border-collapse:collapse; }
  th{ text-align:left; color:var(--mut); font-weight:600; font-size:12px; padding:6px 10px 6px 0; border-bottom:1px solid var(--line2); vertical-align:bottom; }
  td{ padding:8px 10px 8px 0; border-bottom:1px solid var(--line); font-variant-numeric:tabular-nums; font-size:13px; vertical-align:top; }
  tr:last-child td, tr:last-child th{ border-bottom:none; }
  td.name,th.name{ max-width:250px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  td.when{ white-space:nowrap; }
  td.r,th.r{ text-align:right; }
  .scroll{ overflow-x:auto; }
  .scroll table{ min-width:560px; }
  .scroll.fit table{ min-width:0; }
  .scroll.fit td button{ white-space:nowrap; }
  td.detail{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; color:var(--mut); white-space:normal; word-break:break-word; min-width:220px; }
  .daytable td, .daytable th{ white-space:nowrap; text-align:right; padding-inline:8px; }
  .daytable td:first-child, .daytable th:first-child{ text-align:left; padding-left:0; position:sticky; left:0; background:var(--bg2); }
  .daytable button{ background:none; border:0; padding:0; min-height:0; color:var(--blue); }
  .daytable tr[aria-current="true"] td{ background:var(--bg3); }

  /* ---- sign in ---- */
  .login-wrap{ min-height:86vh; display:flex; align-items:center; justify-content:center; padding:20px; }
  .login{ width:100%; max-width:380px; background:var(--bg2); border:1px solid var(--line); border-radius:var(--r2); padding:26px; }
  .login h1{ font-size:20px; margin:0 0 6px; letter-spacing:-.01em; }
  .login p{ margin:0 0 16px; color:var(--mut); font-size:13.5px; line-height:1.6; }
  .login label{ display:block; font-size:13px; color:var(--mut); margin:10px 0 6px; }
  .login input{ width:100%; padding:11px 12px; font-size:16px; }
  .login button{ width:100%; margin-top:16px; padding:11px; font-size:14px; }
  .msg{ min-height:18px; font-size:13px; color:var(--red); margin-top:11px; }
  .loading{ padding:60px 0; color:var(--mut); }

  /* ---- the panels that have rules of their own ---- */
  .lb-grid{ display:grid; grid-template-columns:1fr 1fr; gap:10px 12px; margin:10px 0 0; }
  .lb-grid label{ display:flex; flex-direction:column; gap:4px; font-size:12.5px; color:var(--mut); }
  .lb-grid .lb-wide{ grid-column:1 / -1; }
  .lb-grid select, .lb-grid input{ min-width:0; }
  .lb-out{ display:flex; gap:8px; margin-top:12px; }
  .lb-out input{ flex:1; min-width:0; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; }
  .lb-r{ display:flex; align-items:center; justify-content:space-between; gap:10px; padding:5px 0; border-bottom:1px solid var(--line); font-size:13px; }
  .lb-r:last-child{ border-bottom:none; }
  .lb-rn{ overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .ev-card{ margin:12px 0 0; } .ev-card .tbl{ margin-top:10px; }
  .ev-reason{ width:190px; }
  .lb-grid input:disabled{ opacity:.55; }
  .st{ display:inline-block; min-width:52px; text-align:center; font-size:12px; font-weight:600; padding:2px 9px; border-radius:999px; background:var(--bg3); color:var(--mut); white-space:nowrap; }
  .st.good{ color:var(--green); background:#10291d; } .st.warn{ color:var(--gold); background:#2a2010; } .st.bad{ color:var(--red); background:#2d171a; }
  .tagcode{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; color:var(--mut); }
  .posture-row{ display:grid; grid-template-columns:112px minmax(140px,220px) 1fr; gap:12px; align-items:start; padding:10px 0; border-bottom:1px solid var(--line); font-size:13.5px; }
  .posture-row:last-child{ border-bottom:none; }
  .posture-row .pd{ color:var(--mut); line-height:1.55; overflow-wrap:anywhere; }
  .qgrid{ display:grid; grid-template-columns:repeat(auto-fill,minmax(250px,1fr)); gap:12px; }
  .qitem{ display:flex; flex-direction:column; gap:8px; background:var(--bg2); border:1px solid var(--line); border-radius:var(--r); padding:12px; min-width:0; }
  .qitem.busy{ opacity:.55; pointer-events:none; }
  .qpic{ aspect-ratio:16/10; border-radius:8px; background:var(--bg); display:flex; align-items:center; justify-content:center; overflow:hidden; color:var(--dim); font-size:12px; }
  .qpic img{ width:100%; height:100%; object-fit:cover; display:block; }
  .qpic svg{ width:100%; height:100%; display:block; padding:6px; }
  .qname{ font-weight:600; font-size:14px; line-height:1.3; overflow-wrap:anywhere; }
  .qmeta{ font-size:12.5px; color:var(--mut); line-height:1.55; overflow-wrap:anywhere; }
  .qmeta b{ color:var(--tx); font-weight:600; }
  .qacts{ display:flex; gap:6px; flex-wrap:wrap; margin-top:auto; }
  .qacts button{ flex:1 1 auto; }
  .qerr{ font-size:12.5px; color:var(--red); } .qerr:empty{ display:none; }
  .qhead{ display:flex; align-items:center; gap:8px; margin:24px 0 10px; font-size:14px; font-weight:600; }
  .fbrow{ padding:14px 0; border-bottom:1px solid var(--line); }
  .fbrow:first-child{ padding-top:2px; } .fbrow:last-child{ border-bottom:none; padding-bottom:2px; }
  .fbtop{ display:flex; align-items:center; gap:9px; flex-wrap:wrap; margin-bottom:6px; }
  .fbkind{ font-size:12px; font-weight:600; padding:2px 9px; border-radius:20px; background:var(--bg3); }
  .fbwhen{ font-size:12px; color:var(--dim); }
  .fbmail{ font-size:12.5px; color:var(--blue); margin-inline-start:auto; text-decoration:none; overflow-wrap:anywhere; }
  .fbmail:hover{ text-decoration:underline; } .fbmail.dim{ color:var(--dim); }
  .fbmsg{ margin:0 0 5px; font-size:14px; line-height:1.6; white-space:pre-wrap; word-break:break-word; }
  .fbsteps{ margin:0 0 5px; font-size:13px; line-height:1.6; color:var(--mut); white-space:pre-wrap; }
  .fbctx{ margin:0; font-size:12px; color:var(--dim); font-family:ui-monospace,SFMono-Regular,Menlo,monospace; word-break:break-word; }
  .why{ display:grid; grid-template-columns:minmax(150px,230px) 1fr auto; gap:4px 14px; align-items:baseline; padding:10px 0; border-bottom:1px solid var(--line); }
  .why:last-child{ border-bottom:none; }
  .why .wl{ font-weight:600; font-size:13.5px; } .why .wf{ color:var(--mut); font-size:12.5px; line-height:1.5; }
  .why .wn{ font-variant-numeric:tabular-nums; text-align:right; white-space:nowrap; }
  .why .wn span{ display:block; color:var(--dim); font-size:12px; }
  .via{ display:inline-block; margin-inline-start:6px; font-size:11.5px; padding:1px 7px; border-radius:999px; background:#2a2010; color:var(--gold); }

  @media (max-width:1100px){ .daywrap{ grid-template-columns:1fr; } .cal{ position:static; max-width:520px; } }
  @media (max-width:760px){ .heroes.four{ grid-template-columns:repeat(2,minmax(0,1fr)); } }

  /* ---- phone: the menu is a sheet, five places are always in reach ---- */
  @media (max-width:860px){
    .shell.in{ display:block; }
    .side{ display:none; }
    .menu-open .side{ display:flex; position:fixed; inset:0; z-index:40; height:auto; border:0; padding:18px 14px calc(86px + env(safe-area-inset-bottom)); background:var(--bg); }
    .menu-open{ overflow:hidden; }
    .tabs .tab{ min-height:46px; font-size:15px; }
    .foot button{ min-height:46px; font-size:15px; }
    .bar{ position:fixed; z-index:50; left:0; right:0; bottom:0; display:grid; grid-template-columns:repeat(5,1fr); background:#0D1424; border-top:1px solid var(--line2); padding:4px 4px calc(4px + env(safe-area-inset-bottom)); }
    .bar button{ position:relative; display:flex; flex-direction:column; align-items:center; gap:2px; background:transparent; border:0; border-radius:10px; color:var(--mut); font-size:11.5px; min-height:50px; padding:6px 2px; }
    .bar button[aria-current="true"]{ color:var(--tx); background:var(--here); }
    .bar .ic{ width:21px; height:21px; }
    .bar .pill{ position:absolute; top:3px; left:calc(50% + 7px); font-size:10.5px; padding:0 6px; }
    main{ padding:16px 14px calc(96px + env(safe-area-inset-bottom)); }
    select,button,input{ min-height:44px; font-size:14px; }
    input,select{ font-size:16px; }
    .phead h1{ font-size:23px; }
    .seg button{ min-height:42px; padding:6px 15px; }
    .jump{ flex-wrap:nowrap; overflow-x:auto; margin-inline:-14px; padding-inline:14px; scrollbar-width:none; }
    .jump button{ min-height:44px; flex:none; font-size:13px; }
    .heroes{ grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
    .hero{ padding:13px 14px 12px; border-radius:var(--r); }
    .hero .hv, .heroes.four .hero .hv{ font-size:26px; }
    .grid{ grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
    .grid.two,.grid.three,.grid.pair{ grid-template-columns:minmax(0,1fr); }
    .k-val{ font-size:22px; }
    .cd{ min-height:46px; font-size:13px; }
    .daynav button{ min-width:44px; }
    .daytable button{ min-height:0; font-size:13px; }
    .k-how summary, .tv summary, .fold > summary{ min-height:32px; display:flex; align-items:center; }
    .step{ grid-template-columns:1fr auto; } .step .sbar{ grid-column:1 / -1; order:3; }
    .frow{ grid-template-columns:1fr minmax(80px,104px); row-gap:5px; } .fbar{ grid-column:1 / -1; order:3; }
    .posture-row{ grid-template-columns:92px 1fr; } .posture-row .pd{ grid-column:1 / -1; }
    .why{ grid-template-columns:1fr auto; } .why .wf{ grid-column:1 / -1; }
    .lb-grid{ grid-template-columns:1fr; }
  }
  @media (prefers-reduced-motion:reduce){ *{ transition:none !important; animation:none !important; scroll-behavior:auto !important; } }
`;
