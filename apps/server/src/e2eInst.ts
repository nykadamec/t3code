// @ts-nocheck -- throwaway e2e proof: the real DMG of this revision, copied to /Applications
import * as CP from "node:child_process"; import * as FS from "node:fs"; import * as P from "node:path";
import { out, sleep } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts";
const sh = (c, ms = 300_000) => { const r = CP.spawnSync("bash", ["-c", c], { encoding: "utf8", timeout: ms, maxBuffer: 1 << 28 }); return `${r.stdout}${r.stderr}`.trim(); };
export function install() { const o = K.tmp("dmg"), t = Date.now(); let err = "";
  try { D.sh(process.execPath, ["scripts/build-desktop-artifact.ts", "--platform", "mac", "--target", "dmg", "--arch", "arm64", "--skip-build", "--output-dir", o], { env: D.cleanEnv({ CSC_IDENTITY_AUTO_DISCOVERY: "false" }), timeout: 900_000 }); } catch (e) { err = String(e.message).slice(-400).replace(/\s+/g, " "); }
  const dmg = FS.readdirSync(o, { recursive: true }).map(String).find((f) => f.endsWith(".dmg")); if (!dmg) throw new Error(`no dmg: ${err}`);
  const m = K.tmp("mnt"); out(`${K.LABEL} ${P.basename(dmg)} in ${Math.round((Date.now() - t) / 1000)} s ${err} ${sh(`hdiutil attach -nobrowse -quiet -mountpoint '${m}' '${P.join(o, dmg)}'`)}`);
  const app = FS.readdirSync(m).find((f) => f.endsWith(".app")), to = `/Applications/${app}`; sh(`rm -rf '${to}'; ditto '${m}/${app}' '${to}'; hdiutil detach -quiet '${m}'`); out(`${K.LABEL} installed ${to}; ${sh(`codesign -dv '${to}' 2>&1 | grep -E 'Identifier|Signature' | tr '\n' ' '`)}`); return to; }
/** Opened through LaunchServices like a double click, so macOS counts the app itself for its permissions. */
export async function start(app, root, settings, extra = {}) {
  const home = P.join(root, "home"), ud = P.join(home, "userdata"), rt = P.join(ud, "server-runtime.json"); FS.mkdirSync(ud, { recursive: true }); if (settings) FS.writeFileSync(P.join(ud, "settings.json"), JSON.stringify(settings)); FS.rmSync(rt, { force: true });
  const env = { T3CODE_HOME: home, T3CODE_DESKTOP_USER_DATA_DIR: P.join(root, "ud"), T3CODE_DISABLE_AUTO_UPDATE: "true", T3CODE_TELEMETRY_ENABLED: "0", DO_NOT_TRACK: "1", ...extra };
  out(`${K.LABEL} open ${sh(`open -n -a '${app}' ${Object.entries(env).map(([k, v]) => `--env '${k}=${v}'`).join(" ")} --args --use-mock-keychain --remote-debugging-port=9333`)}`);
  const b = await K.until(async () => { try { return await D.pw().chromium.connectOverCDP("http://127.0.0.1:9333"); } catch { return null; } }, 90_000, "debugging port"), page = await K.until(() => b.contexts()[0]?.pages().find((p) => !p.url().startsWith("devtools:")), 60_000, "window");
  await K.until(() => FS.existsSync(rt), 120_000, "server"); await page.waitForFunction(() => !!window.desktopBridge); await sleep(1500);
  const state = () => JSON.parse(FS.readFileSync(rt, "utf8")), { environmentId } = await (await fetch(`${state().origin}/.well-known/t3/environment`)).json();
  return { page, b, home, state, environmentId, onboarded: async () => { await D.client(page, {}); await page.reload(); await sleep(3000); }, go: async (h) => { await page.evaluate((h) => { location.hash = h; }, h); await sleep(1500); }, close: async () => { await b.close().catch(() => {}); sh(`pkill -f '^${app}/Contents/'; sleep 2; pkill -9 -f '^${app}/Contents/'`, 20_000); } };
}
