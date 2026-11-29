// Fila de mensagens que não puderam ser enviadas (socket fechado). No
// próximo `onopen` o cliente drena a fila na ordem original. Módulo puro,
// sem dependência de React — testável com vitest.

export type OutboxItem = Record<string, unknown>;

export class Outbox {
  private items: OutboxItem[] = [];
  private readonly cap: number;

  constructor(cap = 100) {
    this.cap = cap;
  }

  // Sempre empilha no fim (ordem de digitação). No limite, descarta a mais
  // antiga para não crescer sem fim durante um longo offline.
  enqueue(item: OutboxItem): void {
    if (this.items.length >= this.cap) this.items.shift();
    this.items.push(item);
  }

  // Remove e devolve tudo (para enviar). Se o envio falhar no meio, use
  // `restore` com o que sobrou — volta para a frente, preservando a ordem.
  drain(): OutboxItem[] {
    const out = this.items;
    this.items = [];
    return out;
  }

  restore(unsent: OutboxItem[]): void {
    if (unsent.length === 0) return;
    this.items = [...unsent, ...this.items].slice(0, this.cap);
  }

  get size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
  }
}
