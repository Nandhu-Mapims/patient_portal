import { PageHeader } from '../components/ui.jsx';
import { HOSPITAL } from '../config.js';

// How the portal handles patient information. Every statement describes what the portal actually does
// (see README "Security model"). The wording needs approval by the hospital before go-live.
const POINTS = [
  {
    title: 'Your records stay at the hospital',
    text: 'The portal shows your visits, reports, medicines and bills from the hospital’s records. It only reads them: nothing you do here changes your hospital records.',
  },
  {
    title: 'Only you see your records',
    text: 'After you sign in, the portal shows only the records under your own UHID. You are signed out after 30 minutes without activity, and always after 12 hours.',
  },
  {
    title: 'Reports open only inside the portal',
    text: 'Reports can be viewed here but not downloaded, printed or shared from the portal.',
  },
  {
    title: 'What we record',
    text: 'To keep your records secure, the portal records which pages and reports were opened and when. This log holds no medical details. If you use AI Health Insights, the portal also keeps your choice and your latest explanations.',
  },
  {
    title: 'AI Health Insights (only if you agree)',
    text: 'If you choose to use AI Health Insights, your test results, vitals, medicines, departments visited and hospital stays are sent to an AI service (Google Gemini) to write a simple explanation; the Tamil version is translated by Sarvam AI. Your name, UHID, phone number, address and visit numbers are never sent, and dates are sent as month and year only. The explanation is saved in the portal so you can read it again. You can stop at any time on the AI Health Insights page, which deletes the saved explanation. The health checkup suggestion on that page is made by the portal itself from your records, without the AI.',
  },
  {
    title: 'Something wrong in your records?',
    text: 'Please ask the registration desk at the hospital. The portal cannot change your details.',
  },
];

export default function Privacy() {
  return (
    <>
      <PageHeader title="Privacy" subtitle="How the patient portal handles your information" />
      <section className="card privacy-card">
        <ul className="plain privacy-list">
          {POINTS.map((p) => (
            <li key={p.title}>
              <strong>{p.title}</strong>
              <p className="muted">{p.text}</p>
            </li>
          ))}
        </ul>
        <p className="muted small">
          Questions? Call the help desk on <a href={`tel:${HOSPITAL.tollFree.tel}`}>{HOSPITAL.tollFree.label}</a> or
          email <a href={`mailto:${HOSPITAL.email}`}>{HOSPITAL.email}</a>.
        </p>
      </section>
    </>
  );
}
