import { observationText } from "@/lib/i18n";

export function ObservationLine(props: Parameters<typeof observationText>[0]) {
  const text = observationText(props);
  return text ? <small data-observation style={{ display: "block", overflowWrap: "anywhere", fontSize: 12, lineHeight: 1.55 }}>{text}</small> : null;
}
