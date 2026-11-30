import { describe, expect, it } from "vitest";
import { compareVersions, isNewerVersion } from "./version";

describe("compareVersions", () => {
  it("compara por segmento numérico (não lexicográfico)", () => {
    expect(compareVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.9.9", "1.10.0")).toBeLessThan(0);
  });

  it("trata segmentos ausentes como zero", () => {
    expect(compareVersions("1.1", "1.1.0")).toBe(0);
    expect(compareVersions("1.1.1", "1.1")).toBeGreaterThan(0);
  });

  it("ignora pré-lançamento e build", () => {
    expect(compareVersions("1.1.0-beta.2", "1.1.0")).toBe(0);
    expect(compareVersions("1.1.0+42", "1.1.0")).toBe(0);
  });

  it("versões inválidas não quebram a comparação", () => {
    expect(compareVersions("", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.x.0", "1.0.0")).toBe(0);
  });
});

describe("isNewerVersion", () => {
  it("só é true quando o servidor está à frente", () => {
    expect(isNewerVersion("1.1.0", "1.0.0")).toBe(true);
    expect(isNewerVersion("1.0.0", "1.0.0")).toBe(false);
    expect(isNewerVersion("1.0.0", "1.1.0")).toBe(false);
  });
});
