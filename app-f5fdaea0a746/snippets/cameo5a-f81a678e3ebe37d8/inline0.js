
const chosen = new Map();
const BRAVE = "Open brave://flags/#brave-web-bluetooth-api, choose Enabled and restart Brave. Or use Chrome or Edge.";
// Why this browser has no Bluetooth for pages, or nothing when it has.
export function bluetooth_missing() {
  const { bluetooth, userAgent, brave } = navigator;
  if (bluetooth) return;
  if (/iP(hone|ad|od)|Macintosh.*Mobile/.test(userAgent) || (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1))
    return "Browsers on iPhone and iPad can’t reach Bluetooth cutters. Use Chrome or Edge on a computer or Android phone.";
  if (brave) return `Brave keeps Bluetooth off for pages. ${BRAVE} On Linux, also enable brave://flags/#enable-web-bluetooth.`;
  if (/Linux/.test(userAgent) && !/Android/.test(userAgent) && /Chrome\//.test(userAgent))
    return "On Linux this browser keeps Bluetooth off for pages. Open chrome://flags/#enable-web-bluetooth, choose Enabled and restart the browser, or use the desktop app.";
  return "This browser can’t reach Bluetooth devices. Use Chrome or Edge on a computer or Android phone, or the desktop app.";
}

export async function bluetooth_choose(service, all) {
  // The browser compares names letter by letter.
  const named = ["CAMEO", "Cameo", "cameo"].map((namePrefix) => ({ namePrefix }));
  const which = all ? { acceptAllDevices: true } : { filters: [{ services: [service] }, ...named] };
  let device;
  try {
    device = await navigator.bluetooth.requestDevice({ ...which, optionalServices: [service] });
  } catch (e) {
    // Brave offers the search but refuses it until a setting is on.
    if (/globally disabled/i.test(e.message))
      throw new Error(navigator.brave ? `Brave keeps Bluetooth off for pages. ${BRAVE}` : "This browser’s settings keep Bluetooth off for pages. Allow it there, or use Chrome or Edge.");
    if (e.name === "NotFoundError" && !(await navigator.bluetooth.getAvailability().catch(() => true)))
      throw new Error("Bluetooth is off or missing. Turn it on in this device’s settings, allow it for the browser and search again.");
    throw e;
  }
  chosen.set(device.id, device);
  return [device.id, device.name ?? ""];
}

export async function bluetooth_open(id, service, write, reply, status, on_reply, on_status, on_gone) {
  const device = chosen.get(id);
  if (!device) throw new Error("Choose the cutter again.");
  let open = true;
  const gone = () => { if (open) { open = false; on_gone(); } };
  device.addEventListener("gattserverdisconnected", gone, { once: true });
  const close = () => { open = false; device.removeEventListener("gattserverdisconnected", gone); device.gatt.disconnect(); };
  const set_up = async () => {
    const server = await device.gatt.connect();
    const parts = await server.getPrimaryService(service).catch((e) => {
      throw e.name === "NotFoundError" ? new Error("This device isn’t a CAMEO 5 Alpha. Search again and pick the cutter.") : e;
    });
    const listen = async (uuid, tell, needed) => {
      const part = await parts.getCharacteristic(uuid);
      if (!part.properties.notify && !part.properties.indicate) {
        if (needed) throw new Error("The CAMEO reply channel cannot send notifications.");
        return;
      }
      part.addEventListener("characteristicvaluechanged", (e) => {
        const v = e.target.value;
        if (open) tell(new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice());
      });
      await part.startNotifications();
    };
    const out = await parts.getCharacteristic(write);
    await listen(reply, on_reply, true);
    await listen(status, on_status, false);
    return { write: (bytes) => out.writeValueWithResponse(bytes), close };
  };
  // The browser may wait forever for a cutter that is off.
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("The cutter didn’t answer. Check that it’s on and near, then connect again.")), 20_000); });
  try {
    return await Promise.race([set_up(), late]);
  } catch (e) {
    close();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
export function link_write(link, bytes) { return link.write(bytes); }
export function link_close(link) { link.close(); }

// Browsers slow a hidden page's timers down to one a minute, which would stall
// a cut. A worker's timers keep their pace.
let clock, next = 0;
const waiting = new Map();
export function worker_sleep(ms) {
  if (clock === undefined) {
    try {
      const code = "onmessage = (e) => setTimeout(() => postMessage(e.data[0]), e.data[1])";
      clock = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
      clock.onmessage = (e) => { waiting.get(e.data)?.(); waiting.delete(e.data); };
      clock.onerror = () => { clock = null; for (const done of waiting.values()) done(); waiting.clear(); };
    } catch { clock = null; }
  }
  return new Promise((done) => {
    if (!clock) return setTimeout(done, ms);
    waiting.set(++next, done);
    clock.postMessage([next, ms]);
  });
}
