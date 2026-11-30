import { describe, expect, it } from "vitest";
import { translate, type MessageKey } from "./i18n";

describe("translate", () => {
  it("traduz nos três idiomas", () => {
    expect(translate("pt", "common.online")).toBe("Online");
    expect(translate("en", "common.online")).toBe("Online");
    expect(translate("es", "common.online")).toBe("En línea");
  });

  it("substitui placeholders", () => {
    expect(translate("pt", "chat.replyingTo", { name: "ana" })).toBe("Respondendo a ana");
    expect(translate("en", "chat.replyingTo", { name: "ana" })).toBe("Replying to ana");
  });

  it("devolve a própria chave quando não existe tradução", () => {
    expect(translate("es", "does.not.exist" as MessageKey)).toBe("does.not.exist");
  });
});
