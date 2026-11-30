// Fase 18: comparação de versões do InstantBR. O app nativo informa a própria
// versionName (via @capacitor/app) e o servidor informa a versão do APK em
// /api/app/info; o banner de atualização só aparece quando a do servidor é
// maior. Comparação numérica por segmento — "1.10.0" > "1.9.9".

const parse = (version: string): number[] =>
  String(version || "")
    .trim()
    // Descarta pré-lançamento/build ("1.1.0-beta.2" → "1.1.0").
    .split(/[-+]/)[0]
    .split(".")
    .map((part) => {
      const n = Number.parseInt(part, 10);
      return Number.isFinite(n) ? n : 0;
    });

/** > 0 se a > b, < 0 se a < b, 0 se equivalentes. */
export function compareVersions(a: string, b: string): number {
  const left = parse(a);
  const right = parse(b);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** true quando `latest` é realmente mais nova que `installed`. */
export function isNewerVersion(latest: string, installed: string): boolean {
  return compareVersions(latest, installed) > 0;
}
