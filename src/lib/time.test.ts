import { describe, expect, it } from "vitest";
import { formatLastSeen } from "./time";

// Todas as datas em UTC; o formatador converte para America/Sao_Paulo.
const now = new Date("2026-11-29T23:30:00Z"); // 29/11/2026 20:30 em SP

describe("formatLastSeen", () => {
  it("usa 'Hoje' no mesmo dia de São Paulo", () => {
    expect(formatLastSeen("2026-11-29T15:00:00Z", "pt", now)).toBe("Hoje às 12:00");
    expect(formatLastSeen("2026-11-29T15:00:00Z", "en", now)).toBe("Today at 12:00");
    expect(formatLastSeen("2026-11-29T15:00:00Z", "es", now)).toBe("Hoy a las 12:00");
  });

  it("usa 'Ontem' para o dia anterior", () => {
    expect(formatLastSeen("2026-11-28T15:00:00Z", "pt", now)).toBe("Ontem às 12:00");
    expect(formatLastSeen("2026-11-28T15:00:00Z", "en", now)).toBe("Yesterday at 12:00");
  });

  it("mostra data curta no mesmo ano", () => {
    const label = formatLastSeen("2026-03-05T15:00:00Z", "pt", now);
    expect(label).toContain("12:00");
    expect(label).not.toContain("Hoje");
    expect(label).not.toContain("Ontem");
  });

  it("mostra data completa em outro ano", () => {
    expect(formatLastSeen("2025-03-05T15:00:00Z", "pt", now)).toBe("05/03/2025");
  });

  it("devolve null para ausente ou inválida", () => {
    expect(formatLastSeen(null, "pt", now)).toBeNull();
    expect(formatLastSeen(undefined, "pt", now)).toBeNull();
    expect(formatLastSeen("", "pt", now)).toBeNull();
    expect(formatLastSeen("não é data", "pt", now)).toBeNull();
  });
});
