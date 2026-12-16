export const EVENT_TYPES = [
  { value: "palestra", label: "Palestra" },
  { value: "feriado", label: "Feriado" },
  { value: "promocao", label: "Promoção" },
  { value: "workshop", label: "Workshop" },
  { value: "reuniao", label: "Reunião" },
  { value: "evento_social", label: "Evento Social" },
  { value: "outro", label: "Outro" },
] as const;

export const EVENT_DESCRIPTION_MAX_LENGTH = 5000;
export const EVENT_TYPE_MAX_LENGTH = 60;

/** Nome exibido do tipo: rótulo do tipo padrão ou o texto livre salvo pelo admin. */
export function eventTypeLabel(value: string): string {
  return EVENT_TYPES.find((type) => type.value === value)?.label ?? value;
}

/** Valor enviado à API: o código do tipo padrão quando o nome bate, senão o texto digitado. */
export function eventTypeValue(text: string): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  const key = normalized.toLocaleLowerCase("pt-BR");
  return EVENT_TYPES.find((type) => type.value === key || type.label.toLocaleLowerCase("pt-BR") === key)?.value ?? normalized;
}
