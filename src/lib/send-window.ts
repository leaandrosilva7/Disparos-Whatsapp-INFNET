/**
 * Janela de horário de envio: dias da semana e faixa de horas em que o worker pode disparar (fuso de Brasília).
 * Função pura, sem banco: o worker (para decidir se envia) e a API (para avisar a tela) usam a mesma regra.
 * Premissa: o Brasil não tem horário de verão desde 2019; `nextWindowOpening` soma minutos corridos e, se um dia houver
 * mudança de horário, errará no máximo uma hora (o worker confere `isWindowOpen` a cada passada, então não envia fora).
 */
const TZ = "America/Sao_Paulo";
const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DOW: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const DAY_NAMES = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

/** Minutos desde 00:00 e dia da semana (1 = segunda ... 7 = domingo), no horário de Brasília. */
function local(d: Date) {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { dow: DOW[p["weekday"]!]!, min: Number(p["hour"]) * 60 + Number(p["minute"]) };
}

export type SendWindow = { startMin: number; endMin: number; days: number[] };

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** `start`/`end` no formato "HH:MM"; `days` como "1,2,3,4,5". Sem início e fim = sem janela (envia a qualquer hora). */
export function parseSendWindow(start: string | undefined, end: string | undefined, days: string): SendWindow | null {
  if (!start || !end) return null;
  return { startMin: toMin(start), endMin: toMin(end), days: [...new Set(days.split(",").map(Number))].sort() };
}

/** O início vale, o fim não: com 08:00–18:00, às 18:00 em ponto já está fechado. */
export function isWindowOpen(w: SendWindow, d: Date): boolean {
  const { dow, min } = local(d);
  return w.days.includes(dow) && min >= w.startMin && min < w.endMin;
}

/** Próximo instante em que a janela abre (o próprio `d` se já estiver aberta). */
export function nextWindowOpening(w: SendWindow, d: Date): Date | null {
  if (isWindowOpen(w, d)) return d;
  const { dow, min } = local(d);
  const seconds = d.getUTCSeconds() * 1000 + d.getUTCMilliseconds();
  for (let off = 0; off <= 7; off++) {
    const day = ((dow - 1 + off) % 7) + 1;
    if (!w.days.includes(day)) continue;
    if (off === 0 && min >= w.startMin) continue; // hoje já passou do início (e do fim)
    return new Date(d.getTime() - seconds + (off * 1440 + (w.startMin - min)) * 60_000);
  }
  return null;
}

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Texto curto para a tela, ex.: "08:00 às 18:00, seg a sex". */
export function describeSendWindow(w: SendWindow): string {
  const d = w.days;
  const seguidos = d.length > 1 && d.every((x, i) => i === 0 || x === d[i - 1]! + 1);
  const dias = d.length === 7 ? "todos os dias" : seguidos ? `${DAY_NAMES[d[0]! - 1]} a ${DAY_NAMES[d[d.length - 1]! - 1]}` : d.map((x) => DAY_NAMES[x - 1]).join(", ");
  return `${hhmm(w.startMin)} às ${hhmm(w.endMin)}, ${dias}`;
}
