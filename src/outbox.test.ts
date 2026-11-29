import { describe, expect, it } from "vitest";
import { Outbox } from "./outbox";

describe("Outbox", () => {
  it("enfileira e drena na ordem original", () => {
    const box = new Outbox();
    box.enqueue({ n: 1 });
    box.enqueue({ n: 2 });
    box.enqueue({ n: 3 });
    expect(box.size).toBe(3);
    expect(box.drain()).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    expect(box.size).toBe(0);
  });

  it("restore devolve os não enviados para a frente, antes dos novos", () => {
    const box = new Outbox();
    box.enqueue({ n: 1 });
    box.enqueue({ n: 2 });
    const pending = box.drain();
    box.enqueue({ n: 3 }); // nova mensagem chegou antes do retry
    box.restore(pending.slice(1)); // falhou só o 2º
    expect(box.drain()).toEqual([{ n: 2 }, { n: 3 }]);
  });

  it("no limite descarta a mais antiga (não cresce sem fim)", () => {
    const box = new Outbox(3);
    box.enqueue({ n: 1 });
    box.enqueue({ n: 2 });
    box.enqueue({ n: 3 });
    box.enqueue({ n: 4 });
    expect(box.size).toBe(3);
    expect(box.drain()).toEqual([{ n: 2 }, { n: 3 }, { n: 4 }]);
  });

  it("clear esvazia a fila", () => {
    const box = new Outbox();
    box.enqueue({ n: 1 });
    box.clear();
    expect(box.size).toBe(0);
    expect(box.drain()).toEqual([]);
  });

  it("restore com lista vazia não muda nada", () => {
    const box = new Outbox();
    box.enqueue({ n: 1 });
    box.restore([]);
    expect(box.drain()).toEqual([{ n: 1 }]);
  });
});
