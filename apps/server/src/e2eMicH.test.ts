// @ts-nocheck -- throwaway: a real 30 minute microphone recording in the release phone apps
import * as CP from "node:child_process"; import * as FS from "node:fs"; import * as OS from "node:os"; import * as P from "node:path"; import { it } from "vitest";
const [kind, put] = FS.readFileSync(new URL("./e2eLabel.txt", import.meta.url), "utf8").trim().split(" ");
const src = put.replace(/-8098(.*)\/[0-9a-f]+$/, "-8097$1"), W = FS.mkdtempSync(P.join(OS.tmpdir(), "mic-")), repo = P.resolve(import.meta.dirname, "../../.."), t0 = Date.now(), logf = P.join(W, "log");
const env = { ...process.env }; for (const k of Object.keys(env)) if (/VITEST|^NODE_ENV$|TOKEN|SECRET|^T3CODE_/.test(k)) delete env[k];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (n, f) => CP.spawnSync("curl", ["-sS", "-m", "300", "-T", f, `${put}/${n}`]);
const log = (s) => { const l = `${((Date.now() - t0) / 1000) | 0}s ${s}`; console.log(`E2E ${l}`); FS.appendFileSync(logf, l + "\n"); send(`hmic-${kind}.log`, logf); };
const sh = (c, ms = 240000) => { const r = CP.spawnSync("bash", ["-c", c], { encoding: "utf8", timeout: ms, env, cwd: W }); return `${r.stdout ?? ""}${r.stderr ?? ""}${r.status ? ` [exit ${r.status}]` : ""}`.trim(); };
const N = kind === "nitro", B = N ? "com.t3tools.nitrotrial" : "com.t3tools.t3code.preview", S = N ? "t3nitro" : "t3code-preview";
let U; const ad = (a, ms = 240000) => sh(`npx --yes agent-device@0.22.0 ${a} --platform ios --udid ${U}`, ms);
const see = () => ad("snapshot -i"), press = (l, r) => ad(`press 'label="${l}"${r ? ` role="${r}"` : ""}'`).split("\n").find((x) => /Tapped|rror/.test(x))?.slice(0, 120);
const shot = (n) => { const f = P.join(W, `hmic-${kind}-${n}.png`); sh(`xcrun simctl io ${U} screenshot '${f}'`); send(`hmic-${kind}-${n}.png`, f); };
const open = (p) => { const o = ad(`open ${B} '${S}://${p}'`); const a = ad("alert accept 2500", 15000); return /accepted/.test(a) ? "alert accepted" : o.split("\n").at(-1).slice(0, 80); };
const SEC = 1812, tone = (s) => 400 + ((s * 7) % 40) * 25; // each second its own tone, 40 different ones
const wav = (f, n) => { const R = 48000, b = Buffer.alloc(44 + n * R * 2); b.write("RIFF"); b.writeUInt32LE(36 + n * R * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(R, 24); b.writeUInt32LE(R * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * R * 2, 40);
  for (let s = 0; s < n; s++) { const w = (2 * Math.PI * tone(s)) / R; for (let i = 0; i < R; i++) b.writeInt16LE((9000 * Math.sin(w * i)) | 0, 44 + (s * R + i) * 2); } FS.writeFileSync(f, b); };
// strongest of the 40 tones in each half second
const read = (pcm) => { const H = 8000, n = Math.floor(pcm.length / H), out = []; for (let h = 0; h < n; h++) { let best = -1, bp = 0, e = 0; for (let k = 0; k < 40; k++) { const c = 2 * Math.cos((2 * Math.PI * (400 + k * 25)) / 16000); let a = 0, b = 0; for (let i = h * H; i < (h + 1) * H; i++) { const x = pcm[i] + c * a - b; b = a; a = x; } const p = a * a + b * b - c * a * b; if (p > bp) { bp = p; best = k; } } for (let i = h * H; i < (h + 1) * H; i += 8) e = Math.max(e, Math.abs(pcm[i])); out.push(e < 60 ? -1 : best); } return out; };
const samples = (f) => { const b = FS.readFileSync(f); return new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length - (b.length % 2))); };
it("real recording", { timeout: 85 * 60_000 }, async () => { let srv; try {
  const [snd] = [sh(`export HOMEBREW_NO_AUTO_UPDATE=1; brew install --quiet switchaudio-osx 2>&1 | tail -1; brew install --cask --quiet blackhole-2ch 2>&1 | tail -1; sudo -n killall coreaudiod; sleep 3; SwitchAudioSource -t output -s 'BlackHole 2ch'; SwitchAudioSource -t input -s 'BlackHole 2ch'; osascript -e 'set volume output volume 100'; echo "in $(SwitchAudioSource -c -t input) ffmpeg $(command -v ffmpeg || echo none)"`)]; log(`sound ${snd.replace(/\s+/g, " ").slice(-260)}`);
  // GitHub's runner images ship this row: the simulator may use the Mac's microphone
  const row = (db, pre) => sh(`for c in com.apple.CoreSimulator.SimulatorTrampoline com.apple.iphonesimulator; do ${pre}sqlite3 "${db}" "INSERT OR REPLACE INTO access (service,client,client_type,auth_value,auth_reason,auth_version,indirect_object_identifier) VALUES ('kTCCServiceMicrophone','$c',0,2,3,1,'UNUSED')"; done; ${pre}sqlite3 "${db}" "select client,auth_value from access where service='kTCCServiceMicrophone'" | tr '\\n' ' '`);
  log(`mic grant system: ${row("/Library/Application Support/com.apple.TCC/TCC.db", "sudo -n ").slice(-300)}`);
  log(`user db: ${sh(`U="$HOME/Library/Application Support/com.apple.TCC"; ls -la "$U" 2>&1 | tail -3; if [ ! -s "$U/TCC.db" ]; then mkdir -p "$U"; sudo -n sqlite3 "/Library/Application Support/com.apple.TCC/TCC.db" ".backup /tmp/u.db"; sudo -n mv /tmp/u.db "$U/TCC.db"; sudo -n chown $(id -u):$(id -g) "$U/TCC.db"; chmod 644 "$U/TCC.db"; fi; ls -la "$U"`).slice(-500)}`);
  log(`mic grant user: ${row(`${OS.homedir()}/Library/Application Support/com.apple.TCC/TCC.db`, "").slice(-300)}`); sh("sudo -n killall tccd; killall tccd; sleep 2");
  wav(P.join(W, "long.wav"), SEC + 30);
  sh(`curl -sSf -m 200 -o app.tgz ${src}/${N ? "nitro" : "rn"}-rel.tgz && tar xzf app.tgz`);
  const dev = JSON.parse(sh("xcrun simctl list devices available -j")).devices; const all = Object.entries(dev).filter(([k]) => /iOS/.test(k)).sort((a, b) => b[0].localeCompare(a[0], "en", { numeric: true })).flatMap(([k, v]) => v.map((d) => ({ ...d, k }))); const d = all.find((x) => /^iPhone \d+( Pro)?$/.test(x.name)) ?? all[0]; U = d.udid; log(`simulator ${d.name} ${d.k.split(".").at(-1)}`);
  log(`boot ${sh(`xcrun simctl boot ${U}; xcrun simctl bootstatus ${U} -b | tail -1; xcrun simctl install ${U} *.app; xcrun simctl privacy ${U} grant microphone ${B}; xcrun simctl listapps ${U} | grep -c ${B}`, 400000).replace(/\s+/g, " ").slice(-160)}`);
  const home = P.join(W, "home"), proj = P.join(W, "garden"), app = P.join(repo, "apps/server"); FS.mkdirSync(P.join(home, "userdata"), { recursive: true }); FS.mkdirSync(proj);
  sh(`git init -qb main; echo demo > README.md; git add .; git -c user.name=t -c user.email=t@example.com commit -qm init`.replace(/^/, `cd '${proj}'; `));
  FS.writeFileSync(P.join(home, "userdata/settings.json"), JSON.stringify({ providerInstances: { devReplay: { driver: "acpRegistry", displayName: "Replay (dev)", config: { source: "local", commandPath: process.execPath, commandArgs: [P.join(app, "scripts/dev-replay-agent.ts")] } } } }));
  const senv = { ...env, T3CODE_TELEMETRY_ENABLED: "false", T3CODE_ENVIRONMENT_LABEL: "Studio" }; const port = 14001;
  srv = CP.spawn(process.execPath, ["src/bin.ts", "serve", "--host", "127.0.0.1", "--port", String(port), "--base-dir", home], { cwd: app, env: senv, stdio: "ignore", detached: true });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`)).ok) break; } catch {} await sleep(500); }
  const w = await (await fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`)).json(); log(`server voiceM4a ${w.capabilities.voiceM4a}`);
  const t3 = (a) => CP.spawnSync(process.execPath, ["src/bin.ts", ...a, "--base-dir", home], { cwd: app, env: senv, encoding: "utf8", timeout: 90000 }).stdout ?? "";
  t3(["project", "add", proj, "--title", "garden"]); let tid; for (let i = 0; i < 12 && !tid; i++) { tid = t3(["thread", "start", proj, "Say hello", "--title", "Long note", "--provider", "devReplay", "--model", "multi-turn"]).match(/mcp:[0-9a-f-]{36}/)?.[0]; if (!tid) await sleep(3000); } log(`thread ${Boolean(tid)}`);
  const url = t3(["auth", "pairing", "create", "--base-url", `http://127.0.0.1:${port}`, "--ttl", "60m", "--label", "phone"]).match(/https?:\/\/\S+pair#token=([A-Z0-9]+)/);
  for (let i = 0; i < 3; i++) { const o = ad(`open ${B} --timeout 300000`, 420000); log(`agent-device ${o.slice(0, 500).replace(/\s+/g, " ")}`); if (!/exit \d|rror/.test(o)) break; } await sleep(6000); shot("0start");
  log(open(N ? `connections/new?pairingUrl=${encodeURIComponent(url[0])}&autoConnect=1` : "connections/new")); await sleep(3000);
  if (!N) { const f = () => see().split("\n").filter((x) => x.includes("text-field")).map((x) => x.match(/@e\d+/)[0]); ad(`fill ${f()[0]} http://127.0.0.1:${port}`); ad(`fill ${f()[1]} ${url[1]}`); }
  log(`pair ${press("Add environment", "button")}`); await sleep(6000); ad("alert accept 1500", 15000); shot("1paired");
  open("settings/voice"); await sleep(3000); log(`raw audio ${press("Raw audio", "switch")}`); await sleep(1500);
  open(`threads/${w.environmentId}/${encodeURIComponent(tid)}`); await sleep(4000); shot("2thread");
  const mic = () => (N ? press("Start dictation") : press("Raw audio", "button")), stop = () => press("Stop voice input", N ? undefined : "button"), att = P.join(home, "userdata/attachments");
  const files = () => (FS.existsSync(att) ? FS.readdirSync(att, { recursive: true }).map((f) => P.join(att, f)).filter((f) => /wav|m4a/.test(f)) : []).map((f) => [f, FS.statSync(f).size]);
  const take = async (n, secs) => { const had = new Set(files().map((f) => f[0])); log(`${n} start ${mic()}`); ad("alert accept 1500", 15000); await sleep(1000); shot(`${n}-1`); if (!/Stop voice input/.test(see())) { await sleep(5000); if (!/Stop voice input/.test(see())) { log(`tccd ${sh("log show --last 90s --style compact --predicate 'process == \"tccd\" AND eventMessage CONTAINS \"Microphone\"' | tail -6").slice(-1500)}`); throw new Error("the recorder did not start"); } } const at = Date.now(); const p = CP.spawn("afplay", [P.join(W, "long.wav")], { stdio: "ignore" });
    while (Date.now() - at < secs * 1000) { await sleep(Math.min(60000, secs * 1000 - (Date.now() - at))); if (secs > 60 && ((Date.now() - at) / 60000 | 0) % 5 === 0) { log(`${n} ${((Date.now() - at) / 1000) | 0} s`); shot(`${n}-now`); } }
    shot(`${n}-2end`); log(`${n} stop ${stop()}`); p.kill(); await sleep(secs > 60 ? 15000 : 5000); shot(`${n}-3attached`); log(`${n} composer ${(see().match(/"(\d+:\d\d)"/g) ?? []).join(" ")}`); log(`${n} send ${press("Send", N ? undefined : "button")}`);
    let got = []; for (let i = 0; i < 30; i++) { await sleep(2000); got = files().filter((f) => !had.has(f[0])); if (got.length && i > 5) break; } shot(`${n}-4sent`); got.sort((a, b) => b[1] - a[1]);
    log(`${n} server ${got.map((f) => `${f[1]} bytes ${((f[1] - 44) / 32000).toFixed(2)} s`).join(", ")}`); const parts = got.map((f) => read(samples(f[0])));
    const seq = got.length > 1 ? (() => { const a = samples(got[0][0]), b = samples(got[1][0]), c = new Int16Array(a.length + b.length); c.set(a); c.set(b, a.length); return { r: read(c), cut: a.length / 8000 }; })() : { r: parts[0] ?? [], cut: 0 };
    // position of every half second in the played clip, by its tone
    const want = (h, o) => ((((h + o) >> 1) * 7) % 40 + 40) % 40; let off = 0, ok = -1; for (let o = -20; o < 60; o++) { const c = seq.r.slice(10, 90).filter((k, i) => k === want(i + 10, o)).length; if (c > ok) { ok = c; off = o; } }
    const bad = seq.r.map((k, h) => (k === want(h, off) || k === want(h, off - 1) || k === want(h, off + 1) ? null : h)).filter((x) => x !== null);
    log(`${n} RESULT half seconds ${seq.r.length}, silent ${seq.r.filter((x) => x < 0).length}, offset ${off / 2} s, wrong ${bad.length} [${bad.slice(0, 12).map((h) => h / 2).join(" ")}], cut at ${seq.cut / 2} s, around the cut ${seq.r.slice(Math.max(0, (seq.cut | 0) - 5), (seq.cut | 0) + 6).join(",")}`); return seq.r.filter((x) => x >= 0).length > 0; };
  if (!(await take("short", 12))) throw new Error("the short recording is silent");
  await take("long", SEC); log("DONE");
} catch (e) { log(`STOPPED ${String(e.stack ?? e).slice(0, 700)}`); try { shot("stopped"); log(see().slice(0, 1500)); } catch {} throw e; } finally { try { process.kill(-srv.pid); } catch {} } });
