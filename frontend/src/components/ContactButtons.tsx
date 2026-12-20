import { Phone, MessageCircle, Mail } from 'lucide-react';

/** Small round Call / WhatsApp / Email buttons for a person, shown only for
 *  the details the server chose to share with the viewer. */
export function ContactButtons({ phone, email, name }: { phone?: string; email?: string; name?: string }) {
  const wa = phone ? phone.replace(/[^\d]/g, '') : '';
  const cls = 'w-8 h-8 rounded-full flex items-center justify-center transition hover:scale-105';
  if (!phone && !email) return null;
  return (
    <span className="flex items-center gap-1.5 flex-shrink-0">
      {phone && <a href={`tel:${phone}`} className={`${cls} bg-emerald-100 text-emerald-700`} title={`Call ${name || ''}`} aria-label={`Call ${name || ''}`}><Phone size={14} /></a>}
      {wa && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className={`${cls} bg-green-100 text-green-700`} title="WhatsApp" aria-label={`WhatsApp ${name || ''}`}><MessageCircle size={14} /></a>}
      {email && <a href={`mailto:${email}`} className={`${cls} bg-sky-100 text-sky-700`} title={`Email ${name || ''}`} aria-label={`Email ${name || ''}`}><Mail size={14} /></a>}
    </span>
  );
}
