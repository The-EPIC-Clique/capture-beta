// The small pieces every screen is made of: elements, icons and the curves behind the glass.

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}

const ICONS = {
  studio: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="m12 7.5 4 2.3v4.4l-4 2.3-4-2.3V9.8zM8 9.8l4 2.3 4-2.3M12 12.1v4.4"/>',
  invite: '<path d="M20.5 3.5 10 14M20.5 3.5 14 20.5 10 14 3.5 10z"/>',
  people: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19.5c.6-3.6 3.2-5.5 6.500-5.500s5.900 1.900 6.500 5.500M16 5.300a3.500 3.500 0 0 1 0 6.400M18.500 14.600c1.600.900 2.700 2.500 3 4.900"/>',
  back: '<path d="m14.500 5-7 7 7 7"/>',
  next: '<path d="m9.500 5 7 7-7 7"/>',
  face: '<path d="M12 3c-4 0-6.500 2.900-6.500 7.200C5.500 15.500 8.700 21 12 21s6.500-5.500 6.500-10.800C18.500 5.900 16 3 12 3z"/><path d="M9 10.200h.01M15 10.200h.01M12 10.500v3M10 16.500h4"/>',
  turn: '<path d="M12 3.500c-3.600 0-5.800 2.600-5.800 6.400 0 4.700 2.800 9.600 5.800 9.600"/><path d="M15 4.500c1.900 1 3 3 3 5.400M17.500 14l-3 3 3 3M14.500 17H21"/>',
  smile: '<circle cx="12" cy="12" r="8.500"/><path d="M9 9.800h.01M15 9.800h.01M7.800 13.500c.8 2.200 2.300 3.300 4.200 3.300s3.400-1.100 4.200-3.300z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"/>',
  body: '<circle cx="12" cy="5" r="2.200"/><path d="M4.500 11.500 12 9l7.500 2.500M12 9v5.500l-3 6M12 14.500l3 6"/>',
  camera: '<rect x="3" y="6.500" width="18" height="13" rx="3"/><path d="m8 6.500 1.400-2.500h5.200L16 6.500"/><circle cx="12" cy="13" r="3.500"/>',
  send: '<path d="M12 15V3.500M7.500 8 12 3.500 16.500 8M5 12.500V18a2.500 2.500 0 0 0 2.500 2.500h9A2.500 2.500 0 0 0 19 18v-5.500"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M18.700 5.300l-1.400 1.400M6.700 17.300l-1.400 1.400"/>',
  glasses: '<circle cx="7" cy="14" r="3.500"/><circle cx="17" cy="14" r="3.500"/><path d="M10.500 13.500c1-.8 2-.8 3 0M3.500 13 5 7M20.500 13 19 7"/><path d="M4 20 20 4"/>',
  phone: '<rect x="7" y="2.500" width="10" height="19" rx="2.500"/><path d="M11 18.500h2"/>',
  sound: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a7.700 7.700 0 0 1 0 11"/>',
  mute: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5"/>',
  more: '<path d="M5.500 12h.01M12 12h.01M18.500 12h.01" stroke-width="3"/>',
  star: '<path d="m12 3 1.800 6.200L20 12l-6.200 2.800L12 21l-1.800-6.200L4 12l6.200-2.800z"/>',
};

/** One of the line icons above. Decoration only, the words next to it say the same. */
export function icon(name) {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return t.content.firstChild;
}

/** Every height from 4'6" to 7'0" in one wheel, in both units. */
export const HEIGHTS = Array.from({ length: 31 }, (_, i) => i + 54).map((inches) => [(inches * 0.0254).toFixed(3), `${Math.floor(inches / 12)}'${inches % 12}"  (${Math.round(inches * 2.54)} cm)`]);

/** The app someone is reading this in, when it isn't a real browser. Cameras and saved scans don't work well there. */
export const insideAnotherApp = (agent) => /FBAN|FBAV|Instagram|Snapchat|TikTok|musical_ly|BytedanceWebview|Line\/|Twitter|Discord/i.test(agent);
