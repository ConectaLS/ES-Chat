import { differenceInCalendarDays, format } from "date-fns";
import { enUS, es, ptBR } from "date-fns/locale";
import { toZonedTime } from "date-fns-tz";
import { translate, type Language } from "./i18n";

const LOCALES = { pt: ptBR, en: enUS, es };
const TIME_ZONE = "America/Sao_Paulo";

/**
 * Fase 17: "visto por último" legível — Hoje/Ontem, data curta no mesmo ano e
 * data completa em anos anteriores, sempre no fuso de São Paulo e no idioma da
 * interface. Devolve `null` para data ausente/inválida (quem chama decide
 * mostrar "Offline"; antes sobrava um "Visto por último " vazio).
 */
export const formatLastSeen = (
  value: Date | string | number | null | undefined,
  language: Language,
  now: Date = new Date(),
): string | null => {
  if (value === null || value === undefined || value === "") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  const locale = LOCALES[language] ?? ptBR;
  const zoned = toZonedTime(date, TIME_ZONE);
  const zonedNow = toZonedTime(now, TIME_ZONE);
  const days = differenceInCalendarDays(zonedNow, zoned);
  const time = format(zoned, "HH:mm", { locale });

  if (days === 0) return translate(language, "time.todayAt", { time });
  if (days === 1) return translate(language, "time.yesterdayAt", { time });
  if (zoned.getFullYear() === zonedNow.getFullYear()) {
    return translate(language, "time.dateAt", {
      date: format(zoned, "d MMM", { locale }),
      time,
    });
  }
  return translate(language, "time.date", { date: format(zoned, "dd/MM/yyyy", { locale }) });
};
