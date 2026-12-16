import { Badge } from "@/components/ui/badge";
import { CONTACT_MARKING_LABELS } from "../../../shared/modules/contacts/contact-marking.js";
import "./contact-marking.css";

export function ContactMarkingBadge({ marking }) {
  const label = CONTACT_MARKING_LABELS[marking];
  if (!label) return null;
  return <Badge variant="secondary" className="contact-marking text-caption" data-contact-marking={marking}>{label}</Badge>;
}
