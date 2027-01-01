// Widget iPhone du homelab : l'orbe ouvre Jarvis dans l'app Home Assistant, 2 touches éteignent le salon ou le bureau.
// Les touches appellent un webhook de HA (homeassistant/packages/widget.yaml), joignable seulement par Tailscale ou
// le Wi-Fi de la maison. Style du projet : fonds neutres, accent ambre, icônes au trait.
const HA = "https://serveurhome.tail935d3b.ts.net";
const JARVIS = HA + "/jarvis/jarvis";   // un lien du widget est en https : la page Jarvis s'ouvre dans Safari
const PIECES = [
  { id: "salon", nom: "Salon", icone: "couch" },
  { id: "bureau", nom: "Bureau", icone: "desk" },
];
const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const c = (light, dark) => ({ light, dark });
const GROUND = c("#F6F7F9", "#0C0D10"), WELL = c("#ECEEF2", "#1D2026"), INK = c("#16181D", "#ECEEF2"),
  GRAY = c("#5A616C", "#8E95A1"), ACCENT = c("#B5680F", "#F0A23B"), ON_ACCENT = c("#FFFFFF", "#16181D");
const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: INK, lineLimit: 1, ...o });
const second = (s, font = 13, o = {}) => t(s, font, "regular", { color: GRAY, ...o });
const heure = (ms, ctx) => new Intl.DateTimeFormat(ctx.locale || "fr-FR", { hour: "2-digit", minute: "2-digit", hour12: ctx.units?.hours === 12, timeZone: ctx.timeZone }).format(new Date(ms));
const dernier = (ctx, id) => (ctx.state.log || []).find(e => e.piece === id);
const recent = (ctx, id) => dernier(ctx, id) ?? null;   // la dernière fois que le widget l'a éteint

// L'orbe : 1 disque ambre dans un anneau, le motif de Jarvis (barre du bas de HA)
const orbe = d => ZStack({ width: d + 10, height: d + 10, label: "Jarvis" },
  Circle({ stroke: { color: ACCENT, opacity: 0.35 }, lineWidth: 2, width: d + 10, height: d + 10 }),
  Circle({ fill: ACCENT, width: d, height: d }));

// Une touche : une plaque, l'icône de la pièce, son nom et l'heure du dernier « éteint »
const touche = (ctx, p, h, petit) => {
  const e = recent(ctx, p.id), fait = !!e;
  const ligne = fait ? "Éteint · " + heure(e.at, ctx) : "Éteindre";
  const label = petit
    ? VStack({ spacing: 4, padding: { horizontal: 6, vertical: 8 }, ...FULL },
        Icon(fait ? "check" : p.icone, { font: 17, color: ACCENT, effect: { value: e?.at ?? 0 } }),
        t(p.nom, 13, "semibold"))
    : HStack({ spacing: 12, padding: { horizontal: 12 }, ...FULL },
        Icon(fait ? "check" : p.icone, { font: 20, color: ACCENT, width: 36, height: 36, background: GROUND, cornerRadius: 10, effect: { value: e?.at ?? 0 } }),
        VStack({ align: "leading", spacing: 4, maxWidth: "infinity", frameAlign: "leading" },
          t(p.nom, 15, "semibold"), second(ligne, 13, { monospacedDigit: true })));
  return Button({ action: "eteindre", args: { piece: p.id } },
    ZStack({ height: h, maxWidth: "infinity", background: WELL, cornerRadius: 16,
      label: (fait ? "Salon éteint" : "Éteindre le salon").replace("salon", p.nom.toLowerCase()).replace("Salon", p.nom) }, label));
};

const jarvis = (d, titre, ligne, o = {}) => Link(JARVIS,
  HStack({ spacing: 12, maxWidth: "infinity", frameAlign: "leading", ...o }, orbe(d),
    VStack({ align: "leading", spacing: 8 }, t(titre, titre.length > 8 ? 17 : 20, "bold", { accentable: true }), ligne ? second(ligne, 15) : null)));

const journal = ctx => {
  const log = ctx.state.log || [];
  if (!log.length) return VStack({ spacing: 8, ...FULL },
    Icon("lightbulb", { font: 28, style: "duotone", color: GRAY, fill: { color: ACCENT, opacity: 0.35 } }),
    second("Rien d'éteint d'ici pour l'instant", 15));
  return List({ id: "journal", spacing: 0 },
    Header({ height: 32 }, t("Derniers « éteint »", 17, "semibold", { maxWidth: "infinity", frameAlign: "leading", minScale: 0.8 })),
    log.map(e => HStack({ spacing: 12, height: 36, maxWidth: "infinity" },
      Icon(PIECES.find(p => p.id === e.piece)?.icone ?? "power", { font: 17, color: GRAY }),
      t((PIECES.find(p => p.id === e.piece)?.nom ?? e.piece) + " éteint", 15, "regular", { maxWidth: "infinity", frameAlign: "leading" }),
      second(heure(e.at, ctx), 15, { monospacedDigit: true, fixedSize: true }))));
};

widget = {
  layout: 2,
  initialState: { log: [] },
  actions: {
    async eteindre(ctx, args) {
      const p = PIECES.find(x => x.id === args?.piece);
      if (!p) return;
      const r = await fetch(HA + "/api/webhook/homelab_widget_eteindre_" + p.id, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!r.ok) throw new Error("HTTP " + r.status + " for eteindre " + p.id + ": " + (await r.text()).slice(0, 200));
      ctx.state.log = [{ piece: p.id, at: ctx.now }, ...(ctx.state.log || [])].slice(0, 6);
    },
  },
  render(ctx) {
    const f = ctx.family, root = { containerBackground: { linear: [GROUND, GROUND] }, tint: ACCENT, color: INK, lineGap: 3, padding: 4, ...FULL, spacing: 0 };
    if (f === "small") return VStack({ ...root, align: "leading" },
      jarvis(34, "Jarvis", null, { height: 50 }), Spacer({ minLength: 8 }),
      HStack({ spacing: 8, height: 64, margin: { horizontal: -4, bottom: -4 } }, PIECES.map(p => touche(ctx, p, 64, true))));
    if (f === "medium") return HStack({ ...root, spacing: 12 },
      Link(JARVIS, VStack({ align: "leading", spacing: 0, width: 84, maxHeight: "infinity", frameAlign: "leading" },
        orbe(46), Spacer({ minLength: 0 }), t("Jarvis", 20, "bold", { accentable: true }), second("Ouvrir", 15, { padding: { top: 8 } }))),
      VStack({ spacing: 8, maxWidth: "infinity", margin: { vertical: -4, trailing: -4 } }, PIECES.map(p => touche(ctx, p, 61))));
    const cles = (h, fin) => VStack({ spacing: 8, maxWidth: "infinity", margin: { horizontal: -4, bottom: fin ? -4 : 0 } }, PIECES.map(p => touche(ctx, p, h)));
    const tete = jarvis(64, "Jarvis", "Ouvrir la conversation", { height: 88 });
    if (f === "large") return VStack({ ...root, align: "leading" }, tete, Spacer({ minLength: 16 }), cles(100, true));
    if (f === "extraWide") return HStack({ ...root, spacing: 32, align: "top" },
      VStack({ align: "leading", spacing: 0, ...FULL }, tete, Spacer({ minLength: 16 }), cles(100, true)),
      VStack({ ...FULL }, journal(ctx)));
    // extraLarge : la tête et les touches de large, puis le journal des derniers « éteint »
    return VStack({ ...root, align: "leading" }, tete, Spacer({ minLength: 16 }), cles(100), Spacer({ minLength: 16 }), journal(ctx));
  },
  extraWide: ctx => widget.render(ctx),
};
