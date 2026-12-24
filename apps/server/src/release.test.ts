// @ts-nocheck -- throwaway e2e proof: real input methods in the composer while a pasted image is prepared
import * as CP from "node:child_process"; import * as FS from "node:fs"; import * as Http from "node:http"; import * as Net from "node:net"; import * as P from "node:path"; import * as Z from "node:zlib"; import * as C from "node:crypto"; import { it } from "vite-plus/test";
import { out, sleep, freePort, binTs } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts";
const L = K.LABEL, SAFARI = L.endsWith("safari");
const PY = "com.apple.inputmethod.SCIM.ITABC", JP = "com.apple.inputmethod.Kotoeri.RomajiTyping.Japanese";
// Async on purpose: the proxy and the app must keep running while keys are pressed.
const run = (cmd, args, timeout = 60_000) => new Promise((r) => CP.execFile(cmd, args, { encoding: "utf8", timeout, maxBuffer: 1 << 26 }, (e, so, se) => r(`${so ?? ""}${se ?? ""}`.trim())));
const osa = async (s) => { const r = await run("osascript", ["-e", s], 60_000); if (/error/i.test(r)) out(`${L} osascript ${r.slice(0, 300)}`); return r; };
const CODE = { a: 0, s: 1, h: 4, t: 17, y: 16, o: 31, u: 32, i: 34, j: 38, k: 40, n: 45, e: 14, " ": 49, "\n": 36, "<": 51 };
const press = (k, d) => (k === "PASTE" ? `key code 9 using command down\ndelay ${d}` : k === "ALL" ? `key code 0 using command down\ndelay ${d}` : `key code ${CODE[k]}\ndelay ${d}`);
const keys = (list, d = 0.05) => osa(`tell application "System Events"\n${list.map((k) => press(k, d)).join("\n")}\nend tell`);
function picture(path, w = 4200, h = 3200, tile = 12) {
  const row = w * 3 + 1, raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y += tile) { const line = Buffer.alloc(row), r = C.randomBytes(Math.ceil(w / tile) * 3); for (let x = 0; x < w; x++) { const t = Math.floor(x / tile) * 3; line[1 + x * 3] = r[t]; line[2 + x * 3] = r[t + 1]; line[3 + x * 3] = r[t + 2]; } for (let q = y; q < Math.min(h, y + tile); q++) line.copy(raw, q * row); }
  const chunk = (n, b) => { const len = Buffer.alloc(4), body = Buffer.concat([Buffer.from(n), b]), crc = Buffer.alloc(4); len.writeUInt32BE(b.length); crc.writeUInt32BE(Z.crc32(body)); return Buffer.concat([len, body, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  FS.writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", Z.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]));
}
const PAGE = `<script>(()=>{(async()=>{for(;;){try{const r=await fetch("/__e2e/next");const j=await r.json();if(j.id){let v;try{v=await (0,eval)("(async()=>{"+j.code+"})()")}catch(e){v={error:String(e)}}await fetch("/__e2e/done?id="+j.id,{method:"POST",body:JSON.stringify(v??null)})}}catch{}await new Promise(r=>setTimeout(r,100))}})()})()</script>`;
function proxy(target) {
  const q = [], wait = new Map(); let n = 0;
  const s = Http.createServer((req, res) => { const u = new URL(req.url, "http://x");
    if (u.pathname === "/__e2e/next") { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); return res.end(JSON.stringify(q.shift() ?? {})); }
    if (u.pathname === "/__e2e/done") { let b = ""; req.on("data", (d) => (b += d)).on("end", () => { wait.get(u.searchParams.get("id"))?.(JSON.parse(b)); res.end("ok"); }); return; }
    const up = Http.request({ host: "127.0.0.1", port: target, path: req.url, method: req.method, headers: { ...req.headers, "accept-encoding": "identity" } }, (r) => { const h = { ...r.headers }; if (!/text\/html/.test(h["content-type"] ?? "")) { res.writeHead(r.statusCode, h); return r.pipe(res); } delete h["content-security-policy"]; delete h["content-length"]; delete h.etag; h["cache-control"] = "no-store"; let b = ""; r.setEncoding("utf8"); r.on("data", (d) => (b += d)).on("end", () => { res.writeHead(r.statusCode, h); res.end(b.replace(/<head[^>]*>/, (m) => m + PAGE)); }); });
    up.on("error", () => { res.statusCode = 502; res.end(); }); req.pipe(up); });
  s.on("upgrade", (req, sock, head) => { const c = Net.connect(target, "127.0.0.1", () => { c.write(`${req.method} ${req.url} HTTP/1.1\r\n${req.rawHeaders.reduce((t, x, i) => t + x + (i % 2 ? "\r\n" : ": "), "")}\r\n`); c.write(head); sock.pipe(c).pipe(sock); }); c.on("error", () => sock.destroy()); sock.on("error", () => c.destroy()); });
  const ev = (code, ms = 20_000) => new Promise((r, no) => { const id = String(++n), t = setTimeout(() => { wait.delete(id); no(new Error(`page did not answer: ${code.slice(0, 80)}`)); }, ms); wait.set(id, (v) => { clearTimeout(t); wait.delete(id); r(v); }); q.push({ id, code }); });
  return new Promise((r) => s.listen(0, "127.0.0.1", () => r({ port: s.address().port, ev, close: () => { s.closeAllConnections(); s.close(); } })));
}
// Watches only. Text is compared with what the input method itself reported as committed.
const WATCH = `if(!window.W){const W=window.W={log:[],done:"",starts:0,t0:0,n:0,keys:0};W.ed=()=>[...document.querySelectorAll('[contenteditable="true"]')].filter(x=>x.editor&&x.offsetParent).at(-1);W.text=()=>{const d=W.ed()?.editor.state.doc;return d?d.textBetween(0,d.content.size,"\\n",n=>"["+n.type.name+"]"):null};const at=()=>Math.round(performance.now()-W.t0);
addEventListener("paste",()=>{W.t0=performance.now();W.log.push("paste")},true);addEventListener("keydown",()=>W.keys++,true);addEventListener("compositionstart",()=>{W.starts++;W.log.push("start@"+at())},true);addEventListener("compositionend",e=>{W.done+=e.data;W.log.push("end("+e.data+")@"+at())},true);
setInterval(()=>{const t=W.text();if(t===null)return;const n=(t.match(/\\[/g)??[]).length;if(n!==W.n){W.log.push("references "+W.n+"->"+n+"@"+at()+(W.ed().editor.view.composing?" WHILE COMPOSING":""));W.n=n}},20)}`;
it("pastes an image while a word is open in a real input method", async () => {
  D.os(); const root = K.tmp("ime"), R = (n) => P.join(root, n), ime = R("ime"); const sw = await run("swiftc", ["-O", P.join(import.meta.dirname, "e2eIme.swift"), "-o", ime], 180_000); if (sw) out(`${L} swiftc ${sw.slice(-400)}`);
  out(`${L} sources ${(await run(ime, ["list"])).split("\n").filter((x) => /Kotoeri|SCIM|ABC|current/.test(x)).join(" ")}`);
  out(`${L} ${(await run(ime, ["enable", "com.apple.inputmethod.SCIM", PY, "com.apple.inputmethod.Kotoeri.RomajiTyping", JP])).replace(/\n/g, "; ")}`);
  D.build(L); const proj = K.repo(R("acme")), ctl = R("ctl"), home = R("home"), settings = { responseStreamingMode: "paragraph", providerInstances: D.acp(null, ctl) };
  let a, srv, px, ev, env, front, go, stop = async () => {};
  try {
    if (!SAFARI) {
      a = await D.launch(root, settings); stop = a.close; await a.onboarded(); env = a.environmentId; out(`${L} electron ${await a.app.evaluate(() => process.versions.electron)}`); out(`${L} network prompt: ${D.declineNetwork()}`); await K.size(a, 1000, 640);
      ev = (c) => a.page.evaluate(`(async()=>{${c}})()`); go = (t) => a.go(`#/${env}/${t}`); const pid = a.app.process().pid;
      front = async () => { await osa('tell application "Finder" to activate'); await sleep(400); await osa(`tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`); await sleep(900); };
      D.addProject(home, proj);
    } else {
      FS.mkdirSync(P.join(home, "userdata"), { recursive: true }); FS.writeFileSync(P.join(home, "userdata", "settings.json"), JSON.stringify(settings)); const port = await freePort(); let log = "";
      srv = CP.spawn(process.execPath, [binTs, "--base-dir", home, "--host", "127.0.0.1", "--port", String(port), "--no-browser"], { env: D.cleanEnv(), cwd: root, stdio: ["ignore", "pipe", "pipe"] }); srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
      px = await proxy(port); ev = px.ev; stop = async () => { px.close(); srv.kill(); }; const url = `http://127.0.0.1:${px.port}`;
      await K.until(async () => { try { return (await fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`)).ok; } catch { return false; } }, 90_000, `server ${log.slice(-600)}`); env = (await (await fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`)).json()).environmentId; D.addProject(home, proj);
      front = async () => { await osa('tell application "Finder" to activate'); await sleep(400); await osa('tell application "Safari" to activate'); await sleep(900); };
      go = async (t) => { await ev(`const e=document.querySelector('[data-thread-item$="${t}"]');if(!e)throw new Error("no row");(e.querySelector('a,[role="button"]')??e).click()`); await sleep(1500); };
      await run("open", ["-a", "Safari", `${url}/pair#token=${/#token=([^\s\x1b]+)/.exec(D.deskCli(home, ["pair"]).stdout)?.[1]}`]); await sleep(14_000);
      await osa('tell application "System Events" to tell process "Safari"\nset position of window 1 to {0, 30}\nset size of window 1 to {1024, 730}\nend tell'); out(`${L} ua ${await ev("return navigator.userAgent")}`);
    }
    const one = await D.thread(home, proj, "Say hello", "Greeting"), two = await D.thread(home, proj, "Say hello again", "Second"); await sleep(3000);
    const st = async () => ev(`const W=window.W,v=W.ed()?.editor.view,t=W.text();const o={composing:v?.composing,focus:document.activeElement===W.ed(),keydowns:W.keys,starts:W.starts,text:t,committed:W.done,same:t===null?null:t.replace(/\\[[\\w-]+\\]|\\s/g,"")===W.done.replace(/\\s/g,""),log:W.log.splice(0)};W.keys=0;W.starts=0;return o`);
    const say = async (n) => { const s = await st(); out(`${L} RESULT ${n}: ${JSON.stringify(s)}`); return s; };
    const focus = async () => { if (!SAFARI) { await a.page.locator('[data-testid="composer-editor"]').last().click(); return; } const p = await ev(`const r=window.W.ed().getBoundingClientRect();return[screenX+r.x+60,screenY+(outerHeight-innerHeight)+r.y+r.height/2]`); D.drag([p, p]); await sleep(400); };
    const enter = async (t) => { await go(t); await ev(`${WATCH};return 1`); await K.until(() => ev("return !!window.W.ed()"), 20_000, "composer"); await focus(); };
    const source = async (id) => { const r = await run(ime, ["select", id]); await front(); await focus(); return r.replace(/\n/g, "; "); };
    const clear = async () => { await keys(["ALL", "<"], 0.15); await sleep(500); const s = await st(); await ev(`window.W.done="";window.W.log.length=0;window.W.t0=performance.now()`); if (s.text) out(`${L} not empty after clear: ${JSON.stringify(s.text)}`); };
    const shot = (n) => D.screen(n, 1024); let pics = 0; const load = async () => { const f = R(`p${++pics}.png`); picture(f); await osa(`set the clipboard to (read (POSIX file "${f}") as «class PNGf»)`); };
    const part = async (n, f) => { try { await f(); } catch (e) { out(`${L} STOPPED ${n}: ${String(e.stack ?? e).slice(0, 700)}`); await shot(`stopped-${n}`); } };
    const click = async (t) => { const b = await a.page.locator(`[data-thread-item$="${t}"]`).boundingBox(); const w = await (await a.app.browserWindow(a.page)).evaluate((x) => x.getContentBounds()); const p = [w.x + b.x + 60, w.y + b.y + b.height / 2]; D.drag([p, p]); await sleep(1500); };
    await enter(one); await source(PY); await shot("ready");
    if (false) for (const [name, id, first, word, commit] of [["pinyin", PY, "nihao", "shijie", " "], ["japanese", JP, "nihonn", "sekai", "\n"]]) {
      await part(name, async () => {
        out(`${L} ${name} ${await source(id)}`); await clear(); await keys([...first, commit], 0.12); await sleep(900); const c = await say(`${name} control word`); if (!c.starts) { await shot(`${name}-control`); throw new Error("input method not engaged"); }
        for (const [n, hold] of [["1.5s", 1500], ["6s", 6000], ["13s", 13_000]]) {
          await clear(); await keys([...first, commit], 0.08); await sleep(600); await load(); await keys(["PASTE", ...word], 0.05); const t = Date.now();
          if (hold > 10_000) { await sleep(8000); await say(`${name} ${n}, still open after 8 s`); }
          await sleep(Math.max(0, hold - (Date.now() - t))); await say(`${name} ${n}, open`); await shot(`${name}-${n}-open`); await keys([commit]); await sleep(2000); await say(`${name} ${n}, committed`); await shot(`${name}-${n}-done`);
          await keys([...first, commit], 0.08); await sleep(800); await say(`${name} ${n}, next word`); await keys(["<"]); await sleep(400); await say(`${name} ${n}, Backspace`);
        }
      });
    }
    if (false) await part("neighbor", async () => { await source(PY); await clear(); await keys([..."nihao", " "], 0.08); await sleep(500); await load(); await keys(["PASTE"]); await sleep(5000); await say("no open word, image pasted"); await keys([..."shijie", " "], 0.08); await sleep(800); await say("no open word, next word"); });
    if (false) await part("send", async () => { await clear(); await keys([..."nihao", " "], 0.08); await sleep(500); await load(); await keys(["PASTE", ..."shijie", " ", "\n"], 0.05); await sleep(7000); await say("sent right after the word"); out(`${L} RESULT agent got: ${FS.readFileSync(`${ctl}.prompts`, "utf8").trim().split("\n").at(-1).slice(0, 700)}`); await shot("sent"); });

    const files = async (...f) => { await run(ime, ["files", ...f]); const n = await run(ime, ["count"]); if (n !== String(f.length)) throw new Error(`clipboard holds ${n} of ${f.length} files`); return `clipboard ${n} files`; }; let fn = 0; const pic = () => { const f = R(`shot${++fn}.png`); picture(f); return f; };
    // Saved images per draft and the unreadable-image message, with the time they appear (saving waits 0.3 s).
    const watchDrafts = () => ev(`const W=window.W;if(!W.dr){W.dr={};W.names=${JSON.stringify({})};setInterval(()=>{let d={};try{d=JSON.parse(localStorage["t3code:composer-drafts:v1"]).state.draftsByThreadKey}catch{}for(const[k,v]of Object.entries(d)){const n=(v.attachments??[]).filter(x=>(x.mimeType??"").startsWith("image/")).length;if((W.dr[k]??0)!==n){W.log.push("draft "+k.slice(-4)+" images "+(W.dr[k]??0)+"->"+n+"@"+Math.round(performance.now()-W.t0)+(W.ed()?.editor.view.composing?" WHILE COMPOSING":""));W.dr[k]=n}}const e=document.body.textContent.includes("could not be read as an image");if(e!==!!W.err){W.err=e;W.log.push("error "+(e?"shown":"gone")+"@"+Math.round(performance.now()-W.t0)+(W.ed()?.editor.view.composing?" WHILE COMPOSING":""))}},100)}return 1`);
    await watchDrafts(); await ev(`const W=window.W,o=URL.createObjectURL;W.url=[];URL.createObjectURL=function(b){W.url.push([Math.round(performance.now()-W.t0),location.hash.slice(-4),(b.name??"blob")+" "+b.size]);return o.call(URL,b)};return 1`);
    const urls = async (n) => out(`${L} RESULT ${n}, released: ${JSON.stringify(await ev("const W=window.W,u=W.url.splice(0);return{now:Math.round(performance.now()-W.t0),u}"))}`); out(`${L} thread one ends in ${one.slice(-4)}, two in ${two.slice(-4)}`); const where = () => ev(`return location.hash.slice(-4)`);
    const begin = async () => { for (let i = 1; ; i++) { await clear(); await keys([..."nihao", " "], 0.08); await sleep(600); if ((await ev("return window.W.done")) === "你好") return; if (i === 5) throw new Error("Pinyin not engaged"); out(`${L} Pinyin not engaged, try ${i}`); await run(ime, ["select", "com.apple.keylayout.US"]); await source(PY); } };
    const after = async (n) => { await keys([" "]); await sleep(2000); await say(`${n}, committed`); await shot(n.replace(/ /g, "-")); await keys([..."nihao", " "], 0.08); await sleep(800); await say(`${n}, next word`); await keys(["<"]); await sleep(400); await say(`${n}, Backspace`); };
    if (false) await part("mixed", async () => { await begin(); const txt = R("notes.txt"); FS.writeFileSync(txt, "some notes\n".repeat(20)); out(`${L} ${await files(txt, pic())}`); await keys(["PASTE", ..."shijie"], 0.05); await sleep(3000); await say("text file and image, open"); await shot("mixed-open"); await after("text file and image"); });
    await part("two", async () => { await begin(); const p1 = [pic(), pic(), pic(), pic(), pic(), pic()], p2 = pic(); await files(...p1); await osa(`tell application "System Events"\n${press("PASTE", 0.25)}\nend tell\ndo shell script "'${ime}' files '${p2}'"\ntell application "System Events"\n${["PASTE", ..."shijie"].map((k) => press(k, 0.05)).join("\n")}\nend tell`); await sleep(5000); await say("two pastes (6 + 1 images) waiting, open"); await shot("two-open");
      await urls("two pastes, before the switch"); const h = await where(); await osa('tell application "System Events" to key code 30 using {command down, shift down}'); await sleep(700); if ((await where()) === h) await osa('tell application "System Events" to key code 33 using {command down, shift down}'); await sleep(900); await ev(`${WATCH};return 1`); out(`${L} shortcut moved ${h} to ${await where()}`); await say("two images, after the thread shortcut"); await urls("two pastes, just after the switch"); await shot("two-left"); await sleep(9000); await say("two images, 10 s later"); await urls("two pastes, 10 s after the switch"); await go(one); await sleep(1200); await say("two images, back"); await shot("two-back"); });
    await part("other", async () => { await go(one); await focus(); await begin(); await files(pic(), pic(), pic(), pic(), pic(), pic()); await keys(["PASTE"], 0.05); await click(two); await focus(); await clear(); await keys([..."shijie"], 0.05); await sleep(14_000); await urls("images from thread one, word open in thread two"); await say("images pasted in thread one, word open in thread two for 14 s"); await shot("other-open"); await keys([" "]); await sleep(1500); await say("thread two, committed"); await click(one); await sleep(1500); await say("back in thread one"); await shot("other-back"); });
    if (false) await part("unreadable", async () => { await focus(); await begin(); const bad = R("broken.png"); FS.writeFileSync(bad, C.randomBytes(90_000)); out(`${L} ${await files(bad)}`); await keys(["PASTE", ..."shijie"], 0.05); await sleep(4000); await say("unreadable image, open after 4 s"); await shot("unreadable-open"); await sleep(8500); await say("unreadable image, open after 12 s"); await after("unreadable image"); });
  } catch (e) { out(`${L} STOPPED ${String(e.stack ?? e).slice(0, 1200)}`); await D.screen("stopped", 1024); } finally { await stop(); out(`${L} done`); }
}, 1_500_000);
