import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toZonedTime } from "date-fns-tz";

// Formata uma data no fuso de São Paulo (o resto da UI usa este helper).
export const formatSP = (date: Date | string | number, formatStr: string) => {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const spDate = toZonedTime(d, "America/Sao_Paulo");
  return format(spDate, formatStr, { locale: ptBR });
};

export const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
